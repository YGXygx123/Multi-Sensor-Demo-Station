package main

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	gemCfg     = syscall.NewLazyDLL(filepath.Join(os.Getenv("SystemRoot"), "System32", "cfgmgr32.dll"))
	gemKernel  = syscall.NewLazyDLL("kernel32.dll")
	gemCopy    = gemKernel.NewProc("RtlMoveMemory")
	gemLength  = gemKernel.NewProc("lstrlenA")
	gemLibrary *syscall.DLL
	gemLoadMu  sync.Mutex
)

// Ask Windows about the present depth device. A missing driver and a disconnected
// camera both look like an empty device list to the SDK.
func gemDeviceCheck() error {
	const present = 0x100
	var size uint32
	if r, _, _ := gemCfg.NewProc("CM_Get_Device_ID_List_SizeW").Call(uintptr(unsafe.Pointer(&size)), 0, present); r != 0 || size < 2 {
		return nil
	}
	ids := make([]uint16, size)
	if r, _, _ := gemCfg.NewProc("CM_Get_Device_ID_ListW").Call(0, uintptr(unsafe.Pointer(&ids[0])), uintptr(size), present); r != 0 {
		return nil
	}
	depthFound, colorFound := false, false
	for start, i := 0, 0; i < len(ids); i++ {
		if ids[i] != 0 {
			continue
		}
		id := ids[start:i]
		start = i + 1
		upper := strings.ToUpper(syscall.UTF16ToString(id))
		if strings.HasPrefix(upper, "USB\\VID_2BC5&PID_0511\\") {
			colorFound = true
			continue
		}
		if !strings.HasPrefix(upper, "USB\\VID_2BC5&PID_0614\\") {
			continue
		}
		depthFound = true
		var dev, status, problem uint32
		if r, _, _ := gemCfg.NewProc("CM_Locate_DevNodeW").Call(uintptr(unsafe.Pointer(&dev)), uintptr(unsafe.Pointer(&id[0])), 0); r == 0 {
			if r, _, _ := gemCfg.NewProc("CM_Get_DevNode_Status").Call(uintptr(unsafe.Pointer(&status)), uintptr(unsafe.Pointer(&problem)), uintptr(dev), 0); r == 0 && problem != 0 {
				if problem == 28 {
					return errors.New("深度驱动未安装（代码 28）。请安装奥比中光 OpenNI 驱动 4.3.0.22，重新插入相机后重连。")
				}
				return fmt.Errorf("深度设备异常（代码 %d）。请在设备管理器检查 ORBBEC Depth Sensor 并重插相机。", problem)
			}
		}
	}
	if !depthFound {
		return errors.New("未检测到 Gemini 深度设备。请用 USB 3.0 数据线直连电脑，检查设备管理器中的 ORBBEC Depth Sensor 后重连。")
	}
	// 相机内部的集线器上挂着深度和彩色两个模组，彩色模组单独掉线时 SDK 只会报"找不到设备"。
	if !colorFound {
		return errors.New("只识别到深度部分，彩色模组（USB Camera）未被识别。请拔下相机等几秒再插回电脑的 USB 3.0 口；仍不行就换一个接口或数据线。")
	}
	return nil
}

// Keep the library loaded across sessions. Only search the SDK directory and
// System32 for dependencies, never the current working directory or PATH.
func gemLoad() (*syscall.DLL, error) {
	gemLoadMu.Lock()
	defer gemLoadMu.Unlock()
	if gemLibrary != nil {
		return gemLibrary, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(filepath.Dir(exe), "OrbbecSDK")
	for _, file := range []string{"OrbbecSDK.dll", "live555.dll", "ob_usb.dll", "depthengine_2_0.dll"} {
		if info, err := os.Stat(filepath.Join(dir, file)); err != nil || !info.Mode().IsRegular() {
			return nil, fmt.Errorf("缺少 %s。请将 OrbbecSDK v1.10.37 的 Windows x64 DLL 完整放入 %s，再重新连接。", file, dir)
		}
	}
	name := filepath.Join(dir, "OrbbecSDK.dll")
	wide, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	const searchDLLDirAndSystem32 = 0x100 | 0x800
	h, _, err := gemKernel.NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(wide)), 0, searchDLLDirAndSystem32)
	if h == 0 {
		return nil, fmt.Errorf("无法加载 OrbbecSDK。请检查 x64 DLL 和 Microsoft Visual C++ 2015–2022 x64 运行库，重启上位机。%v", err)
	}
	gemLibrary = &syscall.DLL{Name: name, Handle: syscall.Handle(h)}
	return gemLibrary, nil
}

func gemString(addr uintptr) string {
	if addr == 0 {
		return ""
	}
	n, _, _ := gemLength.Call(addr)
	if n == 0 || n > 4096 {
		return ""
	}
	b := make([]byte, n)
	gemCopy.Call(uintptr(unsafe.Pointer(&b[0])), addr, n)
	return string(b)
}

type gemSDK struct {
	dll   *syscall.DLL
	procs map[string]*syscall.Proc
	err   error
}

func (s *gemSDK) proc(name string) *syscall.Proc {
	if p := s.procs[name]; p != nil {
		return p
	}
	p, err := s.dll.FindProc("ob_" + name)
	if err != nil {
		s.err = fmt.Errorf("缺少 ob_%s，请使用 OrbbecSDK v1.10.37 的完整 x64 版本。", name)
		return nil
	}
	s.procs[name] = p
	return p
}

// All v1 calls below have a trailing ob_error **. Keep the first failure and
// skip dependent operations. Cleanup runs independently even after an error.
//
//go:uintptrescapes
func (s *gemSDK) invoke(p *syscall.Proc, fault uintptr, args ...uintptr) (uintptr, uintptr) {
	v, fp, _ := p.Call(append(args, fault)...)
	return v, fp
}

//go:uintptrescapes
func (s *gemSDK) call(name string, args ...uintptr) uintptr {
	if s.err != nil {
		return 0
	}
	p := s.proc(name)
	if p == nil {
		return 0
	}
	var fault uintptr
	v, fp := s.invoke(p, uintptr(unsafe.Pointer(&fault)), args...)
	if fault != 0 {
		msg, _, _ := s.procs["error_message"].Call(fault)
		s.err = fmt.Errorf("相机调用失败，请检查连接并关闭其他相机软件后重连。%s · %s", name, gemString(msg))
		s.procs["delete_error"].Call(fault)
		return 0
	}
	if name == "depth_frame_get_value_scale" {
		return fp // x64 returns float in XMM0
	}
	return v
}

func (s *gemSDK) release(fn string, h uintptr) {
	if h == 0 {
		return
	}
	prior := s.err
	s.err = nil
	s.call(fn, h)
	if prior != nil {
		s.err = prior
	}
}

func (s *gemSDK) enable(pipe, cfg, sensor, height, format uintptr) {
	list := s.call("pipeline_get_stream_profile_list", pipe, sensor)
	defer s.release("delete_stream_profile_list", list)
	profile := s.call("stream_profile_list_get_video_stream_profile", list, gemWidth, height, format, 30)
	defer s.release("delete_stream_profile", profile)
	if profile == 0 && s.err == nil {
		s.err = errors.New("相机不支持所需的 640 像素、30 fps 模式。请检查设备型号和 USB 连接。")
	}
	s.call("config_enable_stream", cfg, profile)
}

func (s *gemSDK) frame(set uintptr, kind string) []byte {
	f := s.call("frameset_"+kind+"_frame", set)
	if f == 0 {
		return nil
	}
	defer s.release("delete_frame", f)
	size := uint32(s.call("frame_data_size", f))
	addr := s.call("frame_data", f)
	width := uint32(s.call("video_frame_width", f))
	height := uint32(s.call("video_frame_height", f))
	if s.err != nil {
		return nil
	}
	if addr == 0 || width != gemWidth || size == 0 || size > 4<<20 ||
		(kind == "color" && height != 480) || (kind != "color" && (height != gemHeight || size != 2*gemPixels)) {
		s.err = errors.New("相机帧尺寸异常，请重新连接 Gemini。")
		return nil
	}
	// Copy while the SDK frame is alive. The HTTP goroutine never owns SDK memory.
	b := make([]byte, size)
	gemCopy.Call(uintptr(unsafe.Pointer(&b[0])), addr, uintptr(size))
	if kind == "depth" {
		scale := math.Float32frombits(uint32(s.call("depth_frame_get_value_scale", f)))
		if s.err != nil {
			return nil
		}
		if !(scale > 0) || math.IsInf(float64(scale), 0) {
			s.err = errors.New("深度单位异常，请检查 SDK 版本。")
			return nil
		}
		if scale != 1 {
			for i := 0; i < len(b); i += 2 {
				mm := math.Round(float64(uint16(b[i])|uint16(b[i+1])<<8) * float64(scale))
				if mm > 65535 {
					mm = 0
				}
				b[i], b[i+1] = byte(uint16(mm)), byte(uint16(mm)>>8)
			}
		}
	}
	return b
}

// ob_camera_param is packed (2x20 bytes of intrinsics, 2x32 distortion,
// 48 transform, 1 mirror). Windows x64 passes the result buffer before pipe.
type gemCameraParams struct {
	Depth          gemIntrinsic
	DepthW, DepthH int16
	Color          gemIntrinsic
	ColorW, ColorH int16
	Other          [113]byte
}

func captureGemini(ctx context.Context, g *gemini) (err error) {
	dll, err := gemLoad()
	if err != nil {
		return err
	}
	if err = gemDeviceCheck(); err != nil {
		return err
	}
	s := &gemSDK{dll: dll, procs: map[string]*syscall.Proc{}}
	if s.proc("error_message") == nil || s.proc("delete_error") == nil {
		return s.err
	}
	defer func() {
		if err == nil {
			err = s.err
		}
	}()
	s.call("set_logger_severity", 5)
	pipe := s.call("create_pipeline")
	if s.err != nil {
		return s.err
	}
	if pipe == 0 {
		return errors.New("无法打开 Gemini，请检查驱动并关闭占用相机的软件。")
	}
	defer s.release("delete_pipeline", pipe)
	dev := s.call("pipeline_get_device", pipe)
	defer s.release("delete_device", dev)
	info := s.call("device_get_device_info", dev)
	defer s.release("delete_device_info", info)
	pid := uint16(s.call("device_info_pid", info))
	if s.err != nil {
		return s.err
	}
	if pid != 0x0614 {
		return errors.New("当前打开的设备不是 Gemini（0614），请断开其他奥比中光相机后重连。")
	}
	name := gemString(s.call("device_info_name", info))
	usb := gemString(s.call("device_info_connection_type", info))
	if strings.HasPrefix(strings.ToUpper(strings.ReplaceAll(usb, " ", "")), "USB2") {
		defer func() {
			if err != nil {
				err = fmt.Errorf("检测到 USB 2.0 降速，请更换 USB 3.0 线并直连电脑的 USB 3.0 口。%w", err)
			}
		}()
	}
	cfg := s.call("create_config")
	defer s.release("delete_config", cfg)
	s.enable(pipe, cfg, 3, 400, 11) // depth Y11
	s.enable(pipe, cfg, 2, 480, 5)  // color MJPG
	s.enable(pipe, cfg, 1, 400, 10) // IR Y10
	if ctx.Err() != nil {
		return nil
	}
	s.call("pipeline_start_with_config", pipe, cfg)
	if s.err != nil {
		return s.err
	}
	defer s.release("pipeline_stop", pipe)
	var params gemCameraParams
	s.call("pipeline_get_camera_param", uintptr(unsafe.Pointer(&params)), pipe)
	if s.err != nil {
		return s.err
	}
	if params.DepthW != 640 || params.DepthH != 400 || params.ColorW != 640 || params.ColorH != 480 ||
		!params.Depth.valid() || !params.Color.valid() || params.Depth.CY >= 400 {
		return errors.New("缺少当前模式的有效出厂内参，请确认相机型号和 SDK 版本后重连。")
	}
	g.mu.Lock()
	g.status.Device, g.status.USB = name, usb
	g.status.Depth, g.status.Color = params.Depth, params.Color
	g.mu.Unlock()
	started := time.Now()
	since := started
	for ctx.Err() == nil {
		set := s.call("pipeline_wait_for_frameset", pipe, 500)
		var frames map[string][]byte
		if set != 0 {
			frames = map[string][]byte{"depth": s.frame(set, "depth"), "color": s.frame(set, "color"), "ir": s.frame(set, "ir")}
			s.release("delete_frame", set)
		}
		if s.err != nil {
			return s.err
		}
		if err = g.publish(frames, &since, started); err != nil {
			return err
		}
	}
	return nil
}
