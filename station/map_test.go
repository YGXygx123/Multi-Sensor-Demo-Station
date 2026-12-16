package main

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAccumulation(t *testing.T) {
	m := &mapWriter{dir: t.TempDir()}
	raw := []byte{232, 3, 0, 0, 24, 252, 255, 255, 0, 0, 0, 0, 80, 7}
	if err := m.begin(10); err != nil {
		t.Fatal(err)
	}
	if m.begin(5) == nil {
		t.Fatal("overlap")
	}
	for i := 0; i < 50000; i++ {
		m.appendPacket(raw, true, true)
	}
	m.appendPacket(nil, false, false)
	m.finish("stop")
	st := m.status()
	if st.Points != 50000 || st.Unchecked != 50000 || st.Rejected != 1 || st.Recording {
		t.Fatal(st)
	}
	b, err := os.ReadFile(st.Path)
	if err != nil {
		t.Fatal(err)
	}
	h := []byte(pcdHeader(50000))
	if !bytes.HasPrefix(b, h) || len(b) != len(h)+50000*17 {
		t.Fatal("file length")
	}
	p := b[len(h):]
	if math.Float32frombits(le.Uint32(p)) != 1 || math.Float32frombits(le.Uint32(p[4:])) != -1 || math.Float32frombits(le.Uint32(p[12:])) != 80 || p[16] != 7 {
		t.Fatal("fields")
	}
	if err = m.begin(1); err != nil {
		t.Fatal(err)
	}
	m.appendPacket(raw, true, false)
	time.Sleep(1200 * time.Millisecond)
	st2 := m.status()
	if st2.Path == "" || st2.Path == st.Path || st2.Recording || st2.Points != 1 {
		t.Fatal(st2)
	}
	if err = m.begin(1); err != nil {
		t.Fatal(err)
	}
	m.finish("stop")
	if files, _ := filepath.Glob(m.dir + "/*"); len(files) != 2 {
		t.Fatal(files)
	}
}
