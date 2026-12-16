# 多传感器演示台 · Multi-Sensor Demo Station

面向教学 / 实验室的多传感器演示台：IMU、磁力计、GPS 罗盘、气压计、3D ToF 等传感器的原理学习资料、交互演示、上位机与硬件设计文档。

## Livox Mid-360 接入

从 `station/` 构建新版上位机，在首页选择「Mid-360 实机」。保留原 2D 雷达仿真和 v0.1 历史安装包。Windows x64 构建需 Go 1.24.7 或兼容的新版本，无第三方依赖。

```powershell
Set-Location station
go test ./...
go build -trimpath -ldflags "-H windowsgui -s -w" -o ..\SensorDemoBench-Mid360.exe .
```

- [连接说明、数据格式与实机验收](docs/上位机/Mid-360接入.md)
- [单文件原理演示](docs/演示Demo/06_激光雷达.html) 可下载后双击，不需要雷达。实机页需运行新版宿主。

## 目录

| 目录 | 内容 |
| --- | --- |
| `docs/学习资料` | 传感器原理、误差、算法与运行逻辑 |
| `docs/演示Demo` | 每个传感器一个单文件交互演示（纯仿真、离线可用，双击 `00_目录.html` 打开）；`tools/build_devinfo.py` 生成「器件资料」内容；`Demo文档` 为 PDF 版说明 |
| `docs/UI设计` | 屏幕框架与四区布局设计说明 |
| `docs/上位机` | 上位机 v0.1（Go 宿主 + Edge 应用窗口 + Web 前端）：可执行文件、源码包 `source.zip` 与说明 |
| `docs/硬件设计` | 演示台总体设计、姿态套件电路与硬件在环设计、串口协议 |
| `docs/项目管理` | 项目索引：决策与待办 |

详细说明见 [docs/项目管理/项目索引.md](docs/项目管理/项目索引.md)。
