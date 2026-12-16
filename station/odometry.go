package main

import "math"

// Incremental scan-to-map alignment. All geometry is in metres in the first
// scan's frame. A pose maps local points into that frame.
type vec [3]float64

func (a vec) add(b vec) vec       { return vec{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a vec) sub(b vec) vec       { return vec{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func (a vec) scale(k float64) vec { return vec{a[0] * k, a[1] * k, a[2] * k} }
func (a vec) dot(b vec) float64   { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func (a vec) cross(b vec) vec {
	return vec{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}
func (a vec) norm() float64 { return math.Sqrt(a.dot(a)) }

type rotation [3]vec

func (r rotation) apply(p vec) vec         { return vec{r[0].dot(p), r[1].dot(p), r[2].dot(p)} }
func (r rotation) inv(p vec) vec           { return r[0].scale(p[0]).add(r[1].scale(p[1])).add(r[2].scale(p[2])) }
func (r rotation) mul(b rotation) rotation { return rotation{b.inv(r[0]), b.inv(r[1]), b.inv(r[2])} }
func turn(w vec) rotation {
	a := w.norm()
	if a < 1e-12 {
		return rotation{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	}
	s, c := math.Sincos(a)
	v := w.scale(1 / a)
	x, y, z := v[0], v[1], v[2]
	k := 1 - c
	return rotation{{c + k*x*x, k*x*y - s*z, k*x*z + s*y}, {k*y*x + s*z, c + k*y*y, k*y*z - s*x}, {k*z*x - s*y, k*z*y + s*x, c + k*z*z}}
}

type pose struct {
	r rotation
	t vec
}

func (p pose) world(v vec) vec { return p.r.apply(v).add(p.t) }

type cell [3]int32

func bin(p vec, side float64) cell {
	return cell{int32(math.Floor(p[0] / side)), int32(math.Floor(p[1] / side)), int32(math.Floor(p[2] / side))}
}

const side = .32

type patch struct {
	mean, normal vec
	cov          [3]vec
	count        int
}

// Online covariance, with a cofactor approximation of the smallest eigenvector.
func (a *patch) insert(p vec) {
	if a.count >= 160 {
		return
	}
	a.count++
	d := p.sub(a.mean)
	a.mean = a.mean.add(d.scale(1 / float64(a.count)))
	e := p.sub(a.mean)
	for i := range d {
		a.cov[i] = a.cov[i].add(e.scale(d[i]))
	}
	if a.count < 6 || a.count%3 != 0 {
		return
	}
	var best vec
	for i := 0; i < 3; i++ {
		v := a.cov[i].cross(a.cov[(i+1)%3])
		if v.dot(v) > best.dot(best) {
			best = v
		}
	}
	a.normal = vec{}
	if best.norm() < float64(a.count*a.count)*0.0000005 {
		return
	}
	n := best.scale(1 / best.norm())
	var residual float64
	for i := range n {
		residual += n[i] * a.cov[i].dot(n)
	}
	if residual < .0012*float64(a.count) {
		a.normal = n
	}
}

type odometry struct {
	pose
	velocity, spin vec
	grid           map[cell]*patch
	frames, misses int
	ratio, rms     float64
}

func newOdom() *odometry { return &odometry{pose: pose{r: turn(vec{})}, grid: make(map[cell]*patch)} }
func (o *odometry) nearest(x vec) *patch {
	k := bin(x, side)
	var delta cell
	for i := range k {
		delta[i] = 1
		if x[i]/side-float64(k[i]) < .5 {
			delta[i] = -1
		}
	}
	var best *patch
	least := .24 * .24
	for i := 0; i < 8; i++ {
		q := k
		for j := range q {
			if i&(1<<j) != 0 {
				q[j] += delta[j]
			}
		}
		a := o.grid[q]
		if a == nil || a.normal == (vec{}) {
			continue
		}
		d := x.sub(a.mean)
		if v := d.dot(d); v < least {
			best = a
			least = v
		}
	}
	return best
}

// Solve the 6x6 symmetric normal equations. Reject weakly constrained scans.
func solve(h [6][7]float64) ([6]float64, bool) {
	var u [6]float64
	for i := 0; i < 6; i++ {
		if h[i][i] < 1.0 {
			return u, false
		}
		for j := i + 1; j < 6; j++ {
			f := h[j][i] / h[i][i]
			for k := i; k < 7; k++ {
				h[j][k] -= f * h[i][k]
			}
		}
	}
	for i := 5; i >= 0; i-- {
		v := h[i][6]
		for k := i + 1; k < 6; k++ {
			v -= h[i][k] * u[k]
		}
		u[i] = v / h[i][i]
	}
	return u, true
}
func (o *odometry) align(samples []vec) (pose, bool) {
	guess := pose{turn(o.spin).mul(o.r), o.t.add(o.velocity)}
	for iter := 0; iter < 10; iter++ {
		var h [6][7]float64
		hits := 0
		sum := 0.
		for _, p := range samples {
			v := guess.r.apply(p)
			x := v.add(guess.t)
			plane := o.nearest(x)
			if plane == nil {
				continue
			}
			n := plane.normal
			d := n.dot(x.sub(plane.mean))
			if math.Abs(d) > .14 {
				continue
			}
			hits++
			sum += d * d
			w := 1 / (1 + d*d/.0025)
			r := v.cross(n)
			j := [7]float64{n[0], n[1], n[2], r[0], r[1], r[2], -d}
			for a := 0; a < 6; a++ {
				for b := a; b < 7; b++ {
					h[a][b] += w * j[a] * j[b]
				}
			}
		}
		o.ratio = float64(hits) / float64(len(samples))
		o.rms = math.Sqrt(sum / float64(max(1, hits)))
		if hits < 65 || o.ratio < .18 {
			return guess, false
		}
		for i := 0; i < 6; i++ {
			for j := 0; j < i; j++ {
				h[i][j] = h[j][i]
			}
		}
		u, ok := solve(h)
		if !ok {
			return guess, false
		}
		t := vec{u[0], u[1], u[2]}
		w := vec{u[3], u[4], u[5]}
		guess.t = guess.t.add(t)
		guess.r = turn(w).mul(guess.r)
		if t.norm() < .0004 && w.norm() < .0002 {
			break
		}
	}
	return guess, o.rms < .055 && guess.t.sub(o.t).norm() < .28
}
func readXYZ(b []byte) vec {
	var p vec
	for i := range p {
		p[i] = float64(int32(le.Uint32(b[4*i:]))) * .001
	}
	return p
}
func putXYZ(b []byte, p vec) {
	for i, x := range p {
		le.PutUint32(b[i*4:], uint32(int32(math.Round(1000*x))))
	}
}

// Use a constant-velocity approximation within each 100 ms scan. Fraction
// is based on valid return order, not an IMU or hardware clock.
func (o *odometry) track(raw []byte) ([]byte, bool) {
	o.ratio = 0
	o.rms = 0
	pts := make([]vec, 0, len(raw)/14)
	offsets := make([]int, 0, len(raw)/14)
	step := max(1, len(raw)/14/2400)
	sample := make([]vec, 0, 2500)
	for i := 0; i+14 <= len(raw); i += 14 {
		p := readXYZ(raw[i:])
		if d := p.dot(p); d < .16 || d > 6400 {
			continue
		}
		f := float64(i)/float64(len(raw)) - .5
		p = p.add(o.r.inv(o.spin.cross(o.r.apply(p)).add(o.velocity)).scale(f))
		if len(pts)%step == 0 {
			sample = append(sample, p)
		}
		pts = append(pts, p)
		offsets = append(offsets, i)
	}
	if len(sample) < 100 {
		return nil, false
	}
	if o.frames > 0 {
		next, ok := o.align(sample)
		var w vec
		for i := range o.r {
			w = w.add(o.r[i].cross(next.r[i]))
		}
		w = o.r.apply(w.scale(-.5))
		if !ok || w.norm() > .16 || next.r[0].dot(o.r[0])+next.r[1].dot(o.r[1])+next.r[2].dot(o.r[2]) < 2.974 {
			o.velocity = vec{}
			o.spin = vec{}
			return nil, false
		}
		o.velocity = next.t.sub(o.t)
		o.spin = w
		o.pose = next
	}
	out := make([]byte, len(pts)*14)
	for i, p := range pts {
		x := o.world(p)
		k := bin(x, side)
		a := o.grid[k]
		if a == nil {
			a = &patch{}
			o.grid[k] = a
		}
		a.insert(x)
		putXYZ(out[i*14:], x)
		copy(out[i*14+12:i*14+14], raw[offsets[i]+12:offsets[i]+14])
	}
	o.frames++
	return out, true
}
