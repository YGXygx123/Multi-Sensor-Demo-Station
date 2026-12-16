package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
	"io"
	"math"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

const (
	gemWidth  = 640
	gemHeight = 400
	gemPixels = gemWidth * gemHeight
)

type gemIntrinsic struct {
	FX, FY, CX, CY float32
}

func (k gemIntrinsic) valid() bool {
	return k.FX > 0 && k.FY > 0 && k.CX >= 0 && k.CY >= 0 && k.CX < gemWidth && k.CY < 480 &&
		!math.IsInf(float64(k.FX+k.FY), 0)
}

type gemStatus struct {
	Running, Connected   bool
	Message, Device, USB string
	Color, Depth         gemIntrinsic
	FPS                  map[string]int
}

type gemFrame struct {
	id   uint64
	at   time.Time
	data []byte // immutable MJPEG, or little-endian uint16 (depth in mm, IR in Y10)
}

type gemStream struct {
	latest *gemFrame
	// The browser may have one request in flight when the user freezes a frame.
	sent  [2]*gemFrame
	count int
}

type gemini struct {
	control sync.Mutex // serialize opening/closing without blocking the capture goroutine
	mu      sync.Mutex
	status  gemStatus
	streams map[string]*gemStream
	owner   string
	seen    time.Time
	seq     uint64
	cancel  context.CancelFunc
	done    chan struct{}
}

func (g *gemini) start(owner string) error {
	g.control.Lock()
	defer g.control.Unlock()
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.status.Running {
		return errors.New("相机正在使用，请先在原窗口断开")
	}
	g.owner, g.seen = owner, time.Now()
	g.streams = map[string]*gemStream{"color": {}, "depth": {}, "ir": {}}
	g.status = gemStatus{Running: true, Message: "正在打开 Gemini，请稍候…"}
	ctx, cancel := context.WithCancel(context.Background())
	g.cancel, g.done = cancel, make(chan struct{})
	go func() {
		err := captureGemini(ctx, g)
		cancel()
		g.mu.Lock()
		defer g.mu.Unlock()
		g.status = gemStatus{Message: "已断开，相机已释放"}
		if err != nil {
			g.status.Message = err.Error()
		}
		g.streams = nil
		close(g.done)
	}()
	return nil
}

func (g *gemini) stop(owner string, force bool) {
	g.control.Lock()
	defer g.control.Unlock()
	if g.cancel != nil && (force || owner == g.owner) {
		g.cancel()
		<-g.done
	}
}

// One SDK frameset can contain only a subset of the three streams.
func (g *gemini) publish(data map[string][]byte, since *time.Time, started time.Time) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	if now.Sub(g.seen) > 10*time.Second {
		return errors.New("页面已离线，相机已释放。请重新连接。")
	}
	ready := true
	for kind, s := range g.streams {
		if b := data[kind]; len(b) > 0 {
			g.seq++
			s.latest = &gemFrame{g.seq, now, b}
			s.count++
		}
		last := started
		if s.latest == nil {
			ready = false
		} else {
			last = s.latest.at
		}
		if now.Sub(last) > 3*time.Second {
			name := map[string]string{"color": "彩色", "depth": "深度", "ir": "红外"}[kind]
			return fmt.Errorf("%s画面中断。请检查 USB 连接，关闭其他相机软件后重新连接。", name)
		}
	}
	if ready && !g.status.Connected {
		g.status.Connected = true
		g.status.Message = "实机在线"
	}
	if elapsed := now.Sub(*since); elapsed >= time.Second {
		fps := map[string]int{}
		for k, s := range g.streams {
			fps[k] = int(math.Round(float64(s.count) / elapsed.Seconds()))
			s.count = 0
		}
		g.status.FPS = fps
		*since = now
	}
	return nil
}

func registerGemini(mux *http.ServeMux) *gemini {
	// 单目识别用的 onnxruntime-web 需要正确的脚本和 WebAssembly 类型，
	// 不能依赖 Windows 注册表里的扩展名映射。
	mime.AddExtensionType(".mjs", "text/javascript; charset=utf-8")
	mime.AddExtensionType(".wasm", "application/wasm")
	g := &gemini{status: gemStatus{Message: "请连接 Gemini 相机"}}
	mux.Handle("/api/gemini/", g)
	return g
}

func (g *gemini) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	host, _, _ := net.SplitHostPort(r.Host)
	origin := r.Header.Get("Origin")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	reply := func(code int, v any) { w.WriteHeader(code); json.NewEncoder(w).Encode(v) }
	fail := func(code int, msg string) { reply(code, map[string]string{"Message": msg}) }
	if (host != "127.0.0.1" && host != "localhost") || r.Header.Get("X-Station") != "gemini" || (origin != "" && origin != "http://"+r.Host) {
		fail(403, "仅允许本机上位机访问")
		return
	}
	owner := r.Header.Get("X-Gemini-Client")
	route := r.Method + " " + r.URL.Path
	switch route {
	case "POST /api/gemini/start":
		if err := g.start(owner); err != nil {
			fail(409, err.Error())
			return
		}
	case "POST /api/gemini/stop":
		g.stop(owner, false)
	case "GET /api/gemini/status", "GET /api/gemini/frame", "POST /api/gemini/save":
	default:
		fail(404, "接口不存在")
		return
	}
	g.mu.Lock()
	status := g.status
	if status.Running && owner != g.owner {
		g.mu.Unlock()
		fail(409, "相机已在其他窗口打开，请先在原窗口断开")
		return
	}
	if route == "GET /api/gemini/status" {
		g.seen = time.Now()
	}
	if route != "GET /api/gemini/frame" && route != "POST /api/gemini/save" {
		g.mu.Unlock()
		reply(200, status)
		return
	}
	q := r.URL.Query()
	kind := q.Get("kind")
	stream := kind
	if kind == "pcd" && r.Method == "POST" {
		stream = "depth"
	}
	s := g.streams[stream]
	if s == nil || !status.Connected {
		g.mu.Unlock()
		fail(409, "请先连接相机并等待有效画面")
		return
	}
	if r.Method == "GET" {
		f := s.latest
		id := strconv.FormatUint(f.id, 10)
		if q.Get("after") == id {
			g.mu.Unlock()
			w.WriteHeader(204)
			return
		}
		if s.sent[0] != f {
			s.sent = [2]*gemFrame{f, s.sent[0]}
		}
		g.mu.Unlock()
		w.Header().Set("X-Frame", id)
		w.Header().Set("X-Time", strconv.FormatInt(f.at.UnixMilli(), 10))
		w.Header().Set("Content-Type", "application/octet-stream")
		if kind == "color" {
			w.Header().Set("Content-Type", "image/jpeg")
		}
		w.Write(f.data)
		return
	}
	id, _ := strconv.ParseUint(q.Get("id"), 10, 64)
	var f *gemFrame
	for _, candidate := range s.sent {
		if candidate != nil && id == candidate.id {
			f = candidate
		}
	}
	g.mu.Unlock()
	if f == nil {
		fail(409, "画面已更新，请定格后再保存")
		return
	}
	path, err := saveGemini(kind, f, status.Depth)
	if err != nil {
		fail(500, "保存失败，请检查磁盘空间和目录权限。"+err.Error())
		return
	}
	reply(200, map[string]string{"Path": path})
}

func saveGemini(kind string, f *gemFrame, k gemIntrinsic) (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(filepath.Dir(exe), "Gemini")
	if err = os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	ext := ".png"
	if kind == "pcd" {
		ext = ".pcd"
	}
	out, err := os.CreateTemp(dir, "Gemini-"+kind+"-"+f.at.Format("20060102-150405")+"-*"+ext)
	if err != nil {
		return "", err
	}
	err = encodeGemini(out, kind, f.data, k)
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(out.Name())
		return "", err
	}
	return out.Name(), nil
}

func encodeGemini(w io.Writer, kind string, data []byte, k gemIntrinsic) error {
	if kind == "color" {
		img, err := jpeg.Decode(bytes.NewReader(data))
		if err != nil {
			return err
		}
		rgb := image.NewRGBA(img.Bounds())
		draw.Draw(rgb, img.Bounds(), img, img.Bounds().Min, draw.Src)
		return png.Encode(w, rgb)
	}
	if len(data) != 2*gemPixels {
		return errors.New("相机帧长度异常")
	}
	if kind == "depth" || kind == "ir" {
		img := image.NewGray16(image.Rect(0, 0, gemWidth, gemHeight))
		for i := 0; i < len(data); i += 2 {
			img.Pix[i], img.Pix[i+1] = data[i+1], data[i]
		}
		return png.Encode(w, img)
	}
	if kind != "pcd" || !k.valid() {
		return errors.New("请检查深度内参")
	}
	var points bytes.Buffer
	var point [12]byte
	for i := 0; i < gemPixels; i++ {
		mm := binary.LittleEndian.Uint16(data[i*2:])
		if mm < 250 || mm > 2500 {
			continue
		}
		z := float32(mm) / 1000
		x := (float32(i%gemWidth) - k.CX) * z / k.FX
		y := (float32(i/gemWidth) - k.CY) * z / k.FY
		binary.LittleEndian.PutUint32(point[:], math.Float32bits(x))
		binary.LittleEndian.PutUint32(point[4:], math.Float32bits(y))
		binary.LittleEndian.PutUint32(point[8:], math.Float32bits(z))
		points.Write(point[:])
	}
	n := points.Len() / 12
	if n == 0 {
		return errors.New("没有有效点，请将目标移至 0.25～2.5 m")
	}
	if _, err := fmt.Fprintf(w, "# .PCD v0.7\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH %d\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS %d\nDATA binary\n", n, n); err != nil {
		return err
	}
	_, err := points.WriteTo(w)
	return err
}
