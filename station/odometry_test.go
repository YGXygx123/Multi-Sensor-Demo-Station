package main

import (
	"bytes"
	"math"
	"math/rand/v2"
	"net/http/httptest"
	"os"
	"testing"
	"time"
)

func TestMovingMap(t *testing.T) {
	m := &mapWriter{dir: t.TempDir()}
	if err := m.beginMode(10, true); err != nil {
		t.Fatal(err)
	}
	defer m.finish("test")
	raw := make([]byte, 40000*14)
	for i := 0; i < 40000; i++ {
		putXYZ(raw[i*14:], vec{1, float64(i%200) / 100, float64(i/200) / 100})
	}
	m.submit(raw)
	for i := 0; i <= 8; i++ {
		if i > 0 {
			m.submit(nil)
		}
		deadline := time.Now().Add(2 * time.Second)
		for m.status().Aligned+m.status().Failed < i+1 {
			if time.Now().After(deadline) {
				t.Fatal(m.status())
			}
			time.Sleep(time.Millisecond)
		}
	}
	s := m.status()
	if s.Recording || s.Aligned != 1 || s.Points != 40000 || s.Failed != 8 {
		t.Fatal(s)
	}
	file, err := os.ReadFile(s.Path)
	header := []byte(pcdHeader(s.Points))
	if err != nil || !bytes.HasPrefix(file, header) || len(file) != len(header)+40000*17 {
		t.Fatal(err, len(file))
	}
	r := httptest.NewRecorder()
	m.previewHTTP(r)
	if r.Header().Get("X-Preview-Points") != "36000" || r.Body.Len() != 36000*14+12 {
		t.Fatal(r.Body.Len())
	}
}

func TestTrackRoom(t *testing.T) {
	o := newOdom()
	rng := rand.New(rand.NewPCG(19, 42))
	for i := 0; i < 35; i++ {
		raw := make([]byte, 14*14000)
		for j := 0; j < 14000; j++ {
			u := math.Max(0, float64(i)-1+float64(j)/14000-.5)
			p := vec{rng.Float64()*6 - 3, rng.Float64()*6 - 3, rng.Float64()*4 - 2}
			k := j % 3
			p[k] = []float64{3, 3, 2}[k] + .01*rng.NormFloat64()
			if j%2 == 0 {
				p[k] *= -1
			}
			p = turn(vec{0, 0, -u * .012}).apply(p.sub(vec{u * .04, u * .013, u * .004}))
			putXYZ(raw[j*14:], p)
		}
		if _, ok := o.track(raw); !ok {
			t.Fatalf("lost at %d %v", i, o.pose)
		}
	}
	target := vec{1.32, .429, .132}
	t.Log(o.t, o.ratio, o.rms)
	if o.t.sub(target).norm() > .04 || o.r[0].sub(turn(vec{0, 0, .396})[0]).norm() > .025 {
		t.Fatal("pose drift")
	}
	if _, ok := o.track(nil); ok {
		t.Fatal("empty scan")
	}
}

func TestRealPCD(t *testing.T) {
	name := os.Getenv("MID360_TEST_PCD")
	if name == "" {
		t.Skip("optional field data")
	}
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	_, b, ok := bytes.Cut(b, []byte("DATA binary\n"))
	if !ok {
		t.Fatal("header")
	}
	for _, speed := range []float64{0, 1} {
		o := newOdom()
		start := time.Now()
		bad := 0
		for i := 0; i < 75; i++ {
			r := make([]byte, 14*15000)
			for j := 0; j < 15000; j++ {
				p := b[(i*15000+j)*17:]
				var x vec
				for k := 0; k < 3; k++ {
					x[k] = float64(math.Float32frombits(le.Uint32(p[k*4:])))
				}
				u := speed * math.Max(0, float64(i)-3+float64(j)/15000-.5)
				x = turn(vec{0, 0, -u * .009}).apply(x.sub(vec{u * .02, u * .004, 0}))
				putXYZ(r[j*14:], x)
			}
			if _, ok := o.track(r); !ok {
				bad++
			}
		}
		delta := o.t.sub(vec{speed * 1.42, speed * .284, 0}).norm()
		t.Log("speed", speed, "lost", bad, "position", o.t, "error", delta, "RMS", o.rms, "ms", time.Since(start).Milliseconds()/75)
		if bad > 5 || delta > .16 {
			t.Fail()
		}
	}
}
