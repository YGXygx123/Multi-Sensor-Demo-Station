package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// One fixed-pose scan per file. Record from the UDP decoder, not the preview.
type mapStatus struct {
	Recording                            bool
	Points, Packets, Unchecked, Rejected int64
	Seconds                              float64
	Limit                                int
	Path, Message                        string
}
type mapWriter struct {
	mu      sync.Mutex
	dir     string
	state   mapStatus
	start   time.Time
	file    *os.File
	buf     *bufio.Writer
	timer   *time.Timer
	scratch []byte
}

func pcdHeader(n int64) string {
	return fmt.Sprintf("# .PCD v0.7 - Point Cloud Data file format\nVERSION 0.7\nFIELDS x y z intensity tag\nSIZE 4 4 4 4 1\nTYPE F F F F U\nCOUNT 1 1 1 1 1\nWIDTH %-12d\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS %-12d\nDATA binary\n", n, n)
}

func (m *mapWriter) begin(seconds int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state.Recording {
		return fmt.Errorf("正在采集，请先保存当前地图")
	}
	if seconds < 1 || seconds > 300 {
		return fmt.Errorf("采集时间须在 1 到 300 秒之间")
	}
	dir := m.dir
	if dir == "" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		dir = filepath.Join(filepath.Dir(exe), "maps")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "Mid360-"+time.Now().Format("20060102-150405")+"-*.partial")
	if err != nil {
		return err
	}
	if _, err = f.WriteString(pcdHeader(0)); err != nil {
		f.Close()
		os.Remove(f.Name())
		return err
	}
	m.start = time.Now()
	m.state = mapStatus{Recording: true, Limit: seconds, Message: "采集中，请保持雷达静止"}
	m.file = f
	m.buf = bufio.NewWriterSize(f, 512*1024)
	m.timer = time.AfterFunc(time.Duration(seconds)*time.Second, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if m.file == f {
			m.finishLocked("定时保存")
		}
	})
	return nil
}

func (m *mapWriter) appendPacket(raw []byte, valid, unchecked bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.state.Recording {
		return
	}
	if !valid {
		m.state.Rejected++
		return
	}
	m.state.Packets++
	if unchecked {
		m.state.Unchecked++
	}
	out := m.scratch[:0]
	for p := raw; len(p) >= 14; p = p[14:] {
		for k := 0; k < 12; k += 4 {
			meters := float32(int32(le.Uint32(p[k:]))) / 1000
			out = le.AppendUint32(out, math.Float32bits(meters))
		}
		out = le.AppendUint32(out, math.Float32bits(float32(p[12])))
		out = append(out, p[13])
	}
	m.scratch = out
	if _, err := m.buf.Write(out); err != nil {
		m.finishLocked("写入失败")
		return
	}
	m.state.Points += int64(len(out) / 17)
}

func (m *mapWriter) finishLocked(reason string) {
	if !m.state.Recording {
		return
	}
	m.timer.Stop()
	st := &m.state
	st.Seconds = time.Since(m.start).Seconds()
	st.Recording = false
	f := m.file
	m.file = nil
	err := m.buf.Flush()
	m.buf = nil
	if err == nil {
		_, err = f.WriteAt([]byte(pcdHeader(st.Points)), 0)
	}
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil && st.Points == 0 {
		st.Message = "未收到有效点，未生成地图"
		os.Remove(f.Name())
		return
	}
	path := f.Name()[:len(f.Name())-len(".partial")] + ".pcd"
	if err == nil {
		err = os.Rename(f.Name(), path)
	}
	if err != nil {
		st.Path = f.Name()
		st.Message = "地图未完成：" + err.Error()
		return
	}
	st.Path = path
	st.Message = reason + "完成"
}

func (m *mapWriter) finish(reason string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.finishLocked(reason)
}
func (m *mapWriter) status() mapStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.state
	if st.Recording {
		st.Seconds = time.Since(m.start).Seconds()
	}
	return st
}
func (m *mapWriter) serve(w http.ResponseWriter, r *http.Request, s *receiver) {
	switch r.Method + " " + r.URL.Path {
	case "POST /api/mid360/map/start":
		var opts struct{ Seconds int }
		opts.Seconds = 10
		if r.ContentLength != 0 && json.NewDecoder(http.MaxBytesReader(w, r.Body, 512)).Decode(&opts) != nil {
			http.Error(w, "参数格式错误", 400)
			return
		}
		if s == nil {
			http.Error(w, "请先连接雷达", 409)
			return
		}
		s.mu.Lock()
		alive := time.Since(s.last) < time.Second
		s.mu.Unlock()
		if !alive {
			http.Error(w, "没有实时数据，请检查雷达连接", 409)
			return
		}
		if err := m.begin(opts.Seconds); err != nil {
			http.Error(w, err.Error(), 409)
			return
		}
	case "POST /api/mid360/map/save":
		m.finish("手动保存")
	case "GET /api/mid360/map/status":
	default:
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(m.status())
}
