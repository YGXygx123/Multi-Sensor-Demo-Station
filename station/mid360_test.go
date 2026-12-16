package main

import (
	"bytes"
	"hash/crc32"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

func packet(kind byte, data []byte) []byte {
	b := append(make([]byte, 36), data...)
	le.PutUint16(b[1:], uint16(len(b)))
	b[5] = 1
	b[10] = kind
	le.PutUint32(b[24:], crc32.ChecksumIEEE(b[28:]))
	return b
}

// Real v0, type 1 sample: 96 records, zero CRC, first return (-204,-166,162).
func TestZeroCRC96(t *testing.T) {
	b := make([]byte, 1380)
	copy(b, []byte{0, 0x64, 5, 0x8e, 0x12, 96, 0, 0x4d, 0x14, 0, 1})
	copy(b[36:], []byte{0x34, 255, 255, 255, 0x5a, 255, 255, 255, 0xa2, 0, 0, 0, 2, 0})
	if out, ok := decodePoints(nil, b); !ok || !bytes.Equal(out, b[36:50]) {
		t.Fatal("valid zero CRC stream rejected")
	}
	b[24] = 1
	if _, ok := decodePoints(nil, b); ok {
		t.Fatal("bad nonzero CRC accepted")
	}
	if _, ok := decodePoints(nil, make([]byte, 36)); ok {
		t.Fatal("empty packet accepted")
	}
}

func TestPoints(t *testing.T) {
	for _, tc := range []struct {
		k       byte
		data    []byte
		x, y, z int32
	}{
		{1, []byte{232, 3, 0, 0, 255, 255, 255, 255, 2, 0, 0, 0, 80, 7}, 1000, -1, 2},
		{2, []byte{100, 0, 255, 255, 2, 0, 80, 7}, 1000, -10, 20},
		{3, []byte{232, 3, 0, 0, 40, 35, 40, 35, 80, 7}, 0, 1000, 0},
	} {
		p := packet(tc.k, tc.data)
		b, ok := decodePoints(nil, p)
		if !ok || len(b) != 14 || int32(le.Uint32(b)) != tc.x || int32(le.Uint32(b[4:])) != tc.y || int32(le.Uint32(b[8:])) != tc.z || b[12] != 80 || b[13] != 7 {
			t.Fatalf("%v", b)
		}
		for i := 0; i < len(p); i++ {
			if _, ok := decodePoints(nil, p[:i]); ok {
				t.Fatal("accepted short packet")
			}
		}
		p[28] ^= 1
		if _, ok := decodePoints(nil, p); ok {
			t.Fatal("bad CRC")
		}
	}
	if b, ok := decodePoints(nil, packet(1, make([]byte, 14))); !ok || len(b) != 0 {
		t.Fatal("empty return")
	}
}
func TestRequest(t *testing.T) {
	if crc16([]byte("123456789")) != 0x29b1 {
		t.Fatal("crc16")
	}
	b := samplingRequest(net.IPv4(192, 168, 1, 50), 123)
	if len(b) != 45 || !bytes.Equal(b[24:], []byte{2, 0, 0, 0, 6, 0, 8, 0, 192, 168, 1, 50, 237, 219, 236, 219, 26, 0, 1, 0, 1}) {
		t.Fatalf("%v", b)
	}
}
func TestLoopback(t *testing.T) {
	ip := net.IPv4(127, 0, 0, 1)
	addr := func(port int) *net.UDPAddr { return &net.UDPAddr{IP: ip, Port: port} }
	ctrl, err := net.ListenUDP("udp4", addr(56100))
	if err != nil {
		t.Fatal(err)
	}
	defer ctrl.Close()
	go func() {
		buf := make([]byte, 100)
		ctrl.SetReadDeadline(time.Now().Add(2 * time.Second))
		n, from, e := ctrl.ReadFromUDP(buf)
		if e != nil || n != 45 {
			return
		}
		b := append(buf[:24:24], 0, 0, 0)
		b[10] = 1
		b[11] = 1
		b[2] = 27
		le.PutUint16(b[18:], crc16(b[:18]))
		le.PutUint32(b[20:], crc32.ChecksumIEEE(b[24:]))
		ctrl.WriteToUDP(b, from)
	}()
	m := http.NewServeMux()
	registerMid360(m)
	request := func(method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "http://127.0.0.1:9000/api/mid360/"+path, bytes.NewBufferString(`{"Host":"127.0.0.1","Device":"127.0.0.1","Active":true}`))
		req.Header.Set("X-Station", "mid360")
		w := httptest.NewRecorder()
		m.ServeHTTP(w, req)
		return w
	}
	if w := request("POST", "start"); w.Code != 200 {
		t.Fatal(w.Body)
	}
	defer request("POST", "stop")
	if got := request("GET", "frame").Header().Get("X-Note"); got != url.PathEscape("配置已确认，等待点云") {
		t.Fatal(got)
	}
	tx, err := net.DialUDP("udp4", addr(56300), addr(56301))
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Close()
	tx.Write([]byte{1})
	tx.Write(packet(1, []byte{1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 7, 8}))
	time.Sleep(120 * time.Millisecond)
	tx.Write(packet(1, make([]byte, 14)))
	time.Sleep(45 * time.Millisecond)
	w := request("GET", "frame")
	if w.Body.Len() != 14 || w.Header().Get("X-Bad") != "1" || w.Header().Get("X-Packets") != "2" {
		t.Fatal(w.Header(), w.Body.Len())
	}
	time.Sleep(1050 * time.Millisecond)
	if request("GET", "frame").Body.Len() != 0 {
		t.Fatal("stale frame")
	}
}
