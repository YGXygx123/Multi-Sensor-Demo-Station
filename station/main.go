// 多传感器演示台 · 上位机宿主程序
//
// 作用：把内嵌的前端界面（web/）通过本机 127.0.0.1 随机端口提供出来，
// 再以 Edge / Chrome 的「应用模式」打开一个独立窗口（无地址栏、无标签页）。
// 窗口关闭后，前端心跳停止，本程序在数秒内自动退出。
//
// 后续接入真实硬件时，可在本程序中增加串口 / USB / ROS 2 读取，
// 通过 /api/... 接口把数据推给前端（前端已预留「硬件 / 回放」数据源入口）。
//
// 命令行参数：
//
//	--kiosk     全屏展示模式（适合演示台大屏，按 Alt+F4 退出）
//	--browser   用系统默认浏览器打开（不使用应用窗口）
//	--port N    指定端口（默认随机）
package main

import (
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"time"
)

//go:embed web
var webFS embed.FS

var lastPing atomic.Int64

func main() {
	live := flag.Bool("mid360", false, "打开 Mid-360 实机页面")
	camera := flag.Bool("gemini", false, "打开 Gemini 实机页面")
	serverOnly := flag.Bool("server", false, "只启动本机服务，调试用")
	kiosk := flag.Bool("kiosk", false, "全屏展示模式")
	useBrowser := flag.Bool("browser", false, "用默认浏览器打开")
	port := flag.Int("port", 0, "监听端口（0 = 随机）")
	flag.Parse()

	sub, err := fs.Sub(webFS, "web")
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	maps := registerMid360(mux)
	defer maps.finish("退出保存")
	gemini := registerGemini(mux)
	defer gemini.stop("", true)
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/ping", func(w http.ResponseWriter, r *http.Request) {
		lastPing.Store(time.Now().UnixNano())
		w.Header().Set("Cache-Control", "no-store")
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("/api/info", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"app":"multi-sensor-demo-bench","version":"0.6.0","source":"simulation+mid360+gemini","os":"%s"}`, runtime.GOOS)
	})

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		fatal("无法监听本地端口：" + err.Error())
	}
	url := fmt.Sprintf("http://%s/", ln.Addr().String())
	if *serverOnly {
		fmt.Println(url)
		log.Fatal(http.Serve(ln, mux))
	}
	go http.Serve(ln, mux)
	if *live {
		url += "live.html#mid360"
	} else if *camera {
		url += "live.html#gemini-depth"
	}

	var cmd *exec.Cmd
	if !*useBrowser {
		cmd = launchAppWindow(url, *kiosk)
	}
	if cmd == nil {
		openDefault(url)
	}

	// 看门狗：首次心跳前最多等 90 s；之后 12 s 收不到心跳即退出
	start := time.Now()
	for {
		time.Sleep(2 * time.Second)
		lp := lastPing.Load()
		if lp == 0 {
			if time.Since(start) > 90*time.Second {
				return
			}
			continue
		}
		if time.Since(time.Unix(0, lp)) > 12*time.Second {
			return
		}
	}
}

// 优先使用 Edge（Windows 10/11 自带），其次 Chrome
func launchAppWindow(url string, kiosk bool) *exec.Cmd {
	var candidates []string
	switch runtime.GOOS {
	case "windows":
		for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
			base := os.Getenv(env)
			if base == "" {
				continue
			}
			candidates = append(candidates,
				filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`),
				filepath.Join(base, `Google\Chrome\Application\chrome.exe`))
		}
	case "darwin":
		candidates = []string{"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
	default:
		candidates = []string{"/usr/bin/microsoft-edge", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"}
	}
	profile := filepath.Join(os.TempDir(), "SensorDemoBench-profile")
	if d, err := os.UserCacheDir(); err == nil {
		profile = filepath.Join(d, "SensorDemoBench", "profile")
	}
	for _, exe := range candidates {
		if _, err := os.Stat(exe); err != nil {
			continue
		}
		args := []string{
			"--app=" + url,
			"--user-data-dir=" + profile,
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-features=Translate",
			"--window-size=1920,1080",
		}
		if kiosk {
			args = append(args, "--kiosk")
		} else {
			args = append(args, "--start-maximized")
		}
		cmd := exec.Command(exe, args...)
		if err := cmd.Start(); err == nil {
			return cmd
		}
	}
	return nil
}

func openDefault(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		fatal("无法打开界面，请在浏览器中访问：" + url)
	}
}

func fatal(msg string) {
	log.Println(msg)
	os.Exit(1)
}
