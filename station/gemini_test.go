package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestGeminiImages(t *testing.T) {
	raw := make([]byte, gemPixels*2)
	samples := []uint16{0, 1, 250, 999, 1023, 2500, 65535}
	for i, n := range samples {
		binary.LittleEndian.PutUint16(raw[2*i:], n)
	}
	for _, kind := range []string{"depth", "ir"} {
		var out bytes.Buffer
		if err := encodeGemini(&out, kind, raw, gemIntrinsic{}); err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(&out)
		if err != nil {
			t.Fatal(err)
		}
		gray, ok := img.(*image.Gray16)
		if !ok || gray.Bounds() != image.Rect(0, 0, 640, 400) {
			t.Fatalf("%s wrong PNG layout", kind)
		}
		for i, n := range samples {
			if got := gray.Gray16At(i, 0).Y; got != n {
				t.Fatalf("%s pixel %d: %d, want %d", kind, i, got, n)
			}
		}
	}
	var in, out bytes.Buffer
	if err := jpeg.Encode(&in, image.NewRGBA(image.Rect(0, 0, 640, 480)), nil); err != nil {
		t.Fatal(err)
	}
	if err := encodeGemini(&out, "color", in.Bytes(), gemIntrinsic{}); err != nil {
		t.Fatal(err)
	}
	cfg, err := png.DecodeConfig(&out)
	if err != nil || cfg.Width != 640 || cfg.Height != 480 {
		t.Fatalf("color PNG: %v %v", cfg, err)
	}
}

func TestGeminiPCD(t *testing.T) {
	raw := make([]byte, gemPixels*2)
	k := gemIntrinsic{400, 500, 320, 200}
	var out bytes.Buffer
	if err := encodeGemini(&out, "pcd", raw, k); err == nil || out.Len() != 0 {
		t.Fatal("accepted empty cloud")
	}
	for i, mm := range []uint16{249, 250, 1000, 2500, 2501} {
		binary.LittleEndian.PutUint16(raw[2*(250*640+418+i):], mm)
	}
	if err := encodeGemini(&out, "pcd", raw, k); err != nil {
		t.Fatal(err)
	}
	h, points, ok := bytes.Cut(out.Bytes(), []byte("DATA binary\n"))
	if !ok || !bytes.Contains(h, []byte("FIELDS x y z\nSIZE 4 4 4\nTYPE F F F\n")) || !bytes.Contains(h, []byte("POINTS 3\n")) || len(points) != 36 {
		t.Fatalf("bad PCD: %q, %d bytes", h, len(points))
	}
	for i, want := range []float32{.25, .1, 1} {
		if got := math.Float32frombits(binary.LittleEndian.Uint32(points[12+4*i:])); got != want {
			t.Fatalf("point component %d: %v, want %v", i, got, want)
		}
	}
	for _, bad := range []gemIntrinsic{{}, {400, 0, 0, 0}, {400, 400, float32(math.NaN()), 0}} {
		if err := encodeGemini(&out, "pcd", raw, bad); err == nil {
			t.Fatal("invalid calibration accepted")
		}
	}
	if err := encodeGemini(&out, "depth", raw[:1], k); err == nil {
		t.Fatal("accepted truncated frame")
	}
}

func gemRequest(handler http.Handler, method, path, client string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://127.0.0.1:8020/api/gemini/"+path, nil)
	r.Header.Set("X-Station", "gemini")
	r.Header.Set("X-Gemini-Client", client)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func TestGeminiBoundaries(t *testing.T) {
	mux := http.NewServeMux()
	registerGemini(mux)
	for _, tc := range []struct {
		host, origin, station string
		want                  int
	}{
		{"127.0.0.1:8020", "http://127.0.0.1:8020", "gemini", 200},
		{"localhost:8020", "", "gemini", 200},
		{"127.0.0.1:8020", "", "mid360", 403},
		{"127.0.0.1:8020", "", "", 403},
		{"127.0.0.1:8020", "https://example.org", "gemini", 403},
		{"example.org:8020", "", "gemini", 403},
	} {
		r := httptest.NewRequest("GET", "http://"+tc.host+"/api/gemini/status", nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-Station", tc.station)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != tc.want || !json.Valid(w.Body.Bytes()) || w.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%+v: %d %s", tc, w.Code, w.Body.String())
		}
	}
	if w := gemRequest(mux, "GET", "start", "a"); w.Code != 404 {
		t.Fatal("GET must not open camera")
	}
	if w := gemRequest(mux, "POST", "save?kind=pcd&id=1", "a"); w.Code != 409 {
		t.Fatal("saved without camera")
	}
}

func TestGeminiSessions(t *testing.T) {
	now := time.Now()
	g := &gemini{owner: "one", seen: now, status: gemStatus{Running: true},
		streams: map[string]*gemStream{"color": {}, "depth": {}, "ir": {}}}
	since := now.Add(-time.Second)
	if err := g.publish(map[string][]byte{"depth": {1, 2}}, &since, now); err != nil || g.status.Connected {
		t.Fatalf("partial frameset: %v", err)
	}
	if err := g.publish(map[string][]byte{"color": {3}, "ir": {4}}, &since, now); err != nil || !g.status.Connected {
		t.Fatalf("streams not ready: %v", err)
	}
	if w := gemRequest(g, "POST", "start", "two"); w.Code != 409 {
		t.Fatal("concurrent start accepted")
	}
	if w := gemRequest(g, "POST", "stop", "two"); w.Code != 409 {
		t.Fatal("other window stopped capture")
	}
	if w := gemRequest(g, "GET", "frame?kind=depth", "two"); w.Code != 409 {
		t.Fatal("shared private frame")
	}
	w := gemRequest(g, "GET", "frame?kind=depth", "one")
	if w.Code != 200 || w.Header().Get("X-Frame") != "1" || !bytes.Equal(w.Body.Bytes(), []byte{1, 2}) {
		t.Fatalf("bad depth frame %v", w)
	}
	if w := gemRequest(g, "GET", "frame?kind=depth&after=1", "one"); w.Code != 204 {
		t.Fatal("duplicate frame")
	}
	if w := gemRequest(g, "POST", "save?kind=pcd&id=999", "one"); w.Code != 409 {
		t.Fatal("stale id accepted")
	}
	for i := 0; i < 2; i++ {
		if err := g.publish(map[string][]byte{"depth": {byte(i)}}, &since, now); err != nil {
			t.Fatal(err)
		}
		gemRequest(g, "GET", "frame?kind=depth", "one")
	}
	if g.streams["depth"].sent[1].id != 4 {
		t.Fatal("lost previous frame")
	}
	if w := gemRequest(g, "POST", "save?kind=depth&id=1", "one"); w.Code != 409 {
		t.Fatal("overwritten id accepted")
	}
	g.streams["ir"].latest.at = now.Add(-4 * time.Second)
	if err := g.publish(nil, &since, now); err == nil || !strings.Contains(err.Error(), "红外") {
		t.Fatal("IR dropout not reported")
	}
	g.seen = now.Add(-11 * time.Second)
	if err := g.publish(nil, &since, now); err == nil || !strings.Contains(err.Error(), "离线") {
		t.Fatal("idle session not released")
	}
}
