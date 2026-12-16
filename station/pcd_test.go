package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSavedMaps(t *testing.T) {
	m := mapWriter{dir: t.TempDir()}
	const name = "Mid360-ICP-20261216-143004-3596101118.pcd"
	for _, n := range []string{name, "other.pcd", name + ".partial"} {
		if err := os.WriteFile(filepath.Join(m.dir, n), []byte("data"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	request := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		m.savedMaps(w, httptest.NewRequest("GET", "/api/mid360/maps"+path, nil))
		return w
	}
	list := request("").Body.String()
	if !strings.Contains(list, name) || strings.Contains(list, "other") || strings.Contains(list, "partial") {
		t.Fatal(list)
	}
	if w := request("/file?name=" + name); w.Code != 200 || w.Body.String() != "data" {
		t.Fatal(w)
	}
	for _, bad := range []string{"../" + name, "other.pcd", name + ".partial"} {
		if w := request("/file?name=" + bad); w.Code != 400 {
			t.Fatal(bad, w.Code)
		}
	}
}
