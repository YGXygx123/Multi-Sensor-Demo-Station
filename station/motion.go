package main

import (
	"math/rand/v2"
	"net/http"
	"strconv"
	"sync/atomic"
)

// The UDP reader hands off immutable scans. Bound the queue so a slow
// processor cannot cause unbounded lag or memory growth.
type tracker struct {
	done    chan struct{}
	scans   chan []byte
	drops   atomic.Int64
	odom    *odometry
	preview []byte
	seen    int64
	track   []vec
}

func (m *mapWriter) submit(scan []byte) {
	t := m.active.Load()
	if t == nil {
		return
	}
	select {
	case t.scans <- scan:
	default:
		t.drops.Add(1)
	}
}
func (m *mapWriter) process(t *tracker) {
	defer func() { t.odom = nil }()
	for {
		var raw []byte
		select {
		case <-t.done:
			return
		case raw = <-t.scans:
		}
		points, ok := t.odom.track(raw)
		m.mu.Lock()
		if m.active.Load() != t {
			m.mu.Unlock()
			return
		}
		s := &m.state
		s.Skipped = t.drops.Load()
		s.Match = t.odom.ratio
		s.RMS = t.odom.rms
		if ok {
			t.odom.misses = 0
			s.Aligned++
			s.Position = t.odom.t
			t.track = append(t.track, s.Position)
			s.Message = "跟踪中 · 请缓慢平移和转向"
			if s.Aligned == 1 {
				s.Message = "已建立起始帧，请先保持静止"
			}
			m.writeLocked(points)
			// Uniform reservoir for display only. The PCD keeps all accepted points.
			const capPoints = 36000
			for b := points; len(b) >= 14; b = b[14:] {
				t.seen++
				if t.seen <= capPoints {
					t.preview = append(t.preview, b[:14]...)
					continue
				}
				i := rand.Int64N(t.seen)
				if i < capPoints {
					copy(t.preview[i*14:], b[:14])
				}
			}
		} else {
			s.Failed++
			t.odom.misses++
			s.Message = "匹配不足，当前帧未写入。请暂停移动"
			if t.odom.misses >= 8 {
				m.finishLocked("跟踪中断，已保留此前匹配结果，保存")
			}
		}
		if len(t.odom.grid) > 450000 {
			m.finishLocked("局部地图容量已达上限，保存")
		}
		m.mu.Unlock()
	}
}

func (m *mapWriter) previewHTTP(w http.ResponseWriter) {
	m.mu.Lock()
	var b []byte
	if t := m.view; t != nil {
		b = append(b, t.preview...)
		for _, p := range t.track {
			var xyz [12]byte
			putXYZ(xyz[:], p)
			b = append(b, xyz[:]...)
		}
		w.Header().Set("X-Preview-Points", strconv.Itoa(len(t.preview)/14))
	}
	m.mu.Unlock()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Write(b)
}
