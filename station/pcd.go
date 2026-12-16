package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
)

// Only completed maps created by the station are exposed through the local API.
var mapName = regexp.MustCompile(`^Mid360-(ICP-)?[0-9]{8}-[0-9]{6}-[0-9]+\.pcd$`)

func (m *mapWriter) mapDir() (string, error) {
	if m.dir != "" {
		return m.dir, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(exe), "maps"), nil
}

func (m *mapWriter) savedMaps(w http.ResponseWriter, r *http.Request) {
	dir, err := m.mapDir()
	if err != nil {
		http.Error(w, "无法定位地图目录", 500)
		return
	}
	root, err := os.OpenRoot(dir)
	list := r.URL.Path == "/api/mid360/maps"
	if err != nil {
		if list && os.IsNotExist(err) {
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("[]"))
			return
		}
		http.Error(w, "地图目录不可用", 404)
		return
	}
	defer root.Close()
	if list {
		entries, err := os.ReadDir(dir)
		if err != nil {
			http.Error(w, "无法读取地图目录", 500)
			return
		}
		type item struct {
			Name       string
			Size, Time int64
		}
		files := []item{}
		for _, e := range entries {
			if !mapName.MatchString(e.Name()) {
				continue
			}
			if info, err := e.Info(); err == nil && info.Mode().IsRegular() {
				files = append(files, item{e.Name(), info.Size(), info.ModTime().UnixMilli()})
			}
		}
		sort.Slice(files, func(i, j int) bool { return files[i].Time > files[j].Time })
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(files)
		return
	}
	name := r.URL.Query().Get("name")
	if !mapName.MatchString(name) {
		http.Error(w, "无效的地图名称", 400)
		return
	}
	info, err := root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() {
		http.Error(w, "地图不存在", 404)
		return
	}
	f, err := root.Open(name)
	if err != nil {
		http.Error(w, "无法读取地图", 404)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, name, info.ModTime(), f)
}
