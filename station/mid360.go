package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"math"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"
)

var le = binary.LittleEndian

// Livox Mid-360 Ethernet protocol v0. Normalize to 14-byte Cartesian records
// (signed millimetres, reflectivity and tag), without allocating per point.
func decodePoints(dst, p []byte) ([]byte, bool) {
	if len(p) < 36 || p[0] != 0 || int(le.Uint16(p[1:])) != len(p) || p[10] < 1 || p[10] > 3 {
		return dst, false
	}
	width := [4]int{0, 14, 8, 10}[p[10]]
	count := int(le.Uint16(p[5:]))
	// Some Mid-360 streams leave the point CRC field zero. Accept only
	// the observed full-size packets in that case, and count them separately.
	sum := le.Uint32(p[24:])
	if count == 0 || len(p) != 36+count*width || (sum == 0 && count != 96) || (sum != 0 && sum != crc32.ChecksumIEEE(p[28:])) {
		return dst, false
	}
	for b := p[36:]; len(b) > 0; b = b[width:] {
		var x, y, z int32
		switch width {
		case 14:
			x = int32(le.Uint32(b))
			y = int32(le.Uint32(b[4:]))
			z = int32(le.Uint32(b[8:]))
		case 8:
			x = int32(int16(le.Uint16(b))) * 10
			y = int32(int16(le.Uint16(b[2:]))) * 10
			z = int32(int16(le.Uint16(b[4:]))) * 10
		case 10:
			r := float64(le.Uint32(b))
			th := float64(le.Uint16(b[4:])) * math.Pi / 18000
			ph := float64(le.Uint16(b[6:])) * math.Pi / 18000
			x = int32(math.Round(r * math.Sin(th) * math.Cos(ph)))
			y = int32(math.Round(r * math.Sin(th) * math.Sin(ph)))
			z = int32(math.Round(r * math.Cos(th)))
		}
		if x == 0 && y == 0 && z == 0 {
			continue
		}
		dst = le.AppendUint32(dst, uint32(x))
		dst = le.AppendUint32(dst, uint32(y))
		dst = le.AppendUint32(dst, uint32(z))
		dst = append(dst, b[width-2], b[width-1])
	}
	return dst, true
}

func crc16(data []byte) uint16 {
	c := uint16(0xffff)
	for _, b := range data {
		c ^= uint16(b) << 8
		for i := 0; i < 8; i++ {
			if c&0x8000 != 0 {
				c = c<<1 ^ 0x1021
			} else {
				c <<= 1
			}
		}
	}
	return c
}

// Set only the cloud destination (0x0006) and sampling mode (0x001a).
// No device IP, firmware or persistent installation settings are requested.
func samplingRequest(ip net.IP, seq uint32) []byte {
	b := make([]byte, 24)
	b = append(b, 2, 0, 0, 0, 6, 0, 8, 0)
	b = append(b, ip.To4()...)
	b = le.AppendUint16(b, 56301)
	b = le.AppendUint16(b, 56300)
	b = append(b, 0x1a, 0, 1, 0, 1)
	b[0] = 0xaa
	le.PutUint16(b[2:], uint16(len(b)))
	le.PutUint32(b[4:], seq)
	le.PutUint16(b[8:], 0x100)
	le.PutUint16(b[18:], crc16(b[:18]))
	le.PutUint32(b[20:], crc32.ChecksumIEEE(b[24:]))
	return b
}

func startSampling(host, device net.IP) string {
	c, err := net.DialUDP("udp4", &net.UDPAddr{IP: host, Port: 56101}, &net.UDPAddr{IP: device, Port: 56100})
	if err != nil {
		return err.Error()
	}
	defer c.Close()
	seq := uint32(time.Now().UnixMilli())
	if _, err = c.Write(samplingRequest(host, seq)); err != nil {
		return err.Error()
	}
	c.SetReadDeadline(time.Now().Add(1200 * time.Millisecond))
	buf := make([]byte, 1500)
	n, err := c.Read(buf)
	if err != nil {
		return "未收到配置应答，请检查 IP、网线和防火墙"
	}
	b := buf[:n]
	if n < 27 || b[0] != 0xaa || b[1] != 0 || int(le.Uint16(b[2:])) != n || le.Uint32(b[4:]) != seq || le.Uint16(b[8:]) != 0x100 || b[10] != 1 || b[11] != 1 || crc16(b[:18]) != le.Uint16(b[18:]) || crc32.ChecksumIEEE(b[24:]) != le.Uint32(b[20:]) {
		return "配置应答无效"
	}
	if b[24] != 0 {
		return fmt.Sprintf("配置失败 0x%02X · 参数 0x%04X", b[24], le.Uint16(b[25:]))
	}
	return "配置已确认，等待点云"
}

type receiver struct {
	maps                *mapWriter
	done                chan struct{}
	conn                *net.UDPConn
	mu                  sync.Mutex
	latest              []byte
	frame, packets, bad int
	unchecked           int
	last                time.Time
	note                string
}

func (s *receiver) read(device net.IP) {
	defer close(s.done)
	buf := make([]byte, 2048)
	block := make([]byte, 0, 320000)
	start := time.Now()
	for {
		n, peer, err := s.conn.ReadFromUDP(buf)
		if err != nil {
			s.maps.finish("断开保存")
			s.mu.Lock()
			s.note = "接收结束：" + err.Error()
			s.mu.Unlock()
			return
		}
		if !peer.IP.Equal(device) || peer.Port != 56300 {
			continue
		}
		now := time.Now()
		if now.Sub(start) > time.Second {
			block = block[:0]
			start = now
		}
		var ok bool
		if len(block) > 14*40000 {
			block = block[:0]
		}
		offset := len(block)
		block, ok = decodePoints(block, buf[:n])
		s.maps.appendPacket(block[offset:], ok, ok && le.Uint32(buf[24:]) == 0)
		s.mu.Lock()
		if ok {
			if now.Sub(s.last) > time.Second {
				s.latest = nil
			}
			s.last = now
			s.packets++
			if le.Uint32(buf[24:]) == 0 {
				s.unchecked++
			}
			if now.Sub(start) >= 100*time.Millisecond {
				s.latest = append([]byte(nil), block...)
				s.maps.submit(s.latest)
				s.frame++
				block = block[:0]
				start = now
			}
		} else {
			s.bad++
		}
		s.mu.Unlock()
	}
}

type settings struct {
	Host, Device string
	Active       bool
}

func localIPs() map[string]*net.IPNet {
	out := map[string]*net.IPNet{}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && (n.IP.IsPrivate() || n.IP.IsLoopback() || n.IP.IsLinkLocalUnicast()) {
			out[n.IP.String()] = n
		}
	}
	return out
}

func registerMid360(mux *http.ServeMux) *mapWriter {
	maps := &mapWriter{}
	var mu sync.Mutex
	var s *receiver
	var cfg settings
	mux.HandleFunc("/api/mid360/", func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := net.SplitHostPort(r.Host)
		if (host != "127.0.0.1" && host != "localhost") || r.Header.Get("X-Station") != "mid360" || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host) {
			http.Error(w, "仅允许本机上位机访问", 403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == "GET" && (r.URL.Path == "/api/mid360/maps" || r.URL.Path == "/api/mid360/maps/file") {
			maps.savedMaps(w, r)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		switch r.Method + " " + r.URL.Path {
		case "GET /api/mid360/info":
			ips := []string{}
			names := map[string]string{}
			adapters, _ := net.Interfaces()
			for _, iface := range adapters {
				addrs, _ := iface.Addrs()
				for _, addr := range addrs {
					ip, _, err := net.ParseCIDR(addr.String())
					if err != nil || ip.To4() == nil {
						continue
					}
					names[ip.String()] = iface.Name
					if iface.Flags&net.FlagUp == 0 {
						names[ip.String()] += " · 未启用"
					}
				}
			}
			for k := range localIPs() {
				ips = append(ips, k)
			}
			json.NewEncoder(w).Encode(map[string]any{"ips": ips, "names": names, "connected": s != nil, "config": cfg})
		case "POST /api/mid360/start":
			var a settings
			if json.NewDecoder(http.MaxBytesReader(w, r.Body, 512)).Decode(&a) != nil {
				http.Error(w, "参数无效", 400)
				return
			}
			local := localIPs()[a.Host]
			dev := net.ParseIP(a.Device).To4()
			if local == nil || dev == nil || !local.Contains(dev) || !dev.IsLoopback() && (!dev.IsPrivate() && !dev.IsLinkLocalUnicast() || dev.Equal(local.IP) || dev[3] == 255 || dev[3] == 0) {
				http.Error(w, "请检查雷达地址并选择同网段的有线网卡", 400)
				return
			}
			if s != nil {
				http.Error(w, "已有接收任务，请先断开", 409)
				return
			}
			c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: local.IP, Port: 56301})
			if err != nil {
				http.Error(w, "点云端口 56301 不可用："+err.Error(), 409)
				return
			}
			c.SetReadBuffer(4 << 20)
			s = &receiver{conn: c, note: "只接收，等待设备推流", maps: maps, done: make(chan struct{})}
			cfg = a
			go s.read(dev)
			if a.Active {
				msg := startSampling(local.IP, dev)
				s.mu.Lock()
				s.note = msg
				s.mu.Unlock()
			}
		case "POST /api/mid360/stop":
			if s != nil {
				s.conn.Close()
				<-s.done
				s = nil
			}
		case "GET /api/mid360/frame":
			if s == nil {
				w.WriteHeader(204)
				return
			}
			s.mu.Lock()
			data := s.latest
			unchecked := s.unchecked
			num, packets, bad, last, note := s.frame, s.packets, s.bad, s.last, s.note
			s.mu.Unlock()
			age := time.Since(last).Milliseconds()
			if last.IsZero() || age > 1000 {
				data = nil
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Frame", fmt.Sprint(num))
			w.Header().Set("X-Packets", fmt.Sprint(packets))
			w.Header().Set("X-Bad", fmt.Sprint(bad))
			w.Header().Set("X-Unchecked", fmt.Sprint(unchecked))
			w.Header().Set("X-Age", fmt.Sprint(age))
			w.Header().Set("X-Note", url.PathEscape(note))
			w.Write(data)
		default:
			maps.serve(w, r, s)
		}
	})
	return maps
}
