# 多传感器演示台 · Multi-Sensor Demo Station

面向教学 / 实验室的多传感器演示台：IMU、磁力计、GPS 罗盘、气压计、3D ToF 等传感器的原理学习资料、交互演示、上位机与硬件设计文档。

## Windows 上位机 v0.4.3

[下载 Windows x64 发布包](https://github.com/JXYQ-XYSY/Multi-Sensor-Demo-Station/releases/download/v0.4.3/Mid360-Station-Windows-v0.4.3.zip) · [版本说明](https://github.com/JXYQ-XYSY/Multi-Sensor-Demo-Station/releases/tag/v0.4.3) · [实机操作与接口](docs/上位机/Mid-360接入.md)

解压到可写目录，双击 `SensorDemoBench-Mid360-v043.exe`，通过顶部菜单选择功能。首次使用前确认系统已安装 Edge 或 Chrome。

| 入口 | 操作 |
| --- | --- |
| 仿真 | 选择 IMU、磁力计、电子罗盘、GPS / RTK、单目、双目或激光雷达，点击算法步骤查看公式。无需硬件，可离线运行。 |
| Mid-360 实机 | 选择有线网卡，输入设备地址。确认收包后可固定机位累积或使用纯激光 ICP 移动建图，地图保存到程序旁的 `maps/`。 |
| PCD 查看器 | 拖入本平台生成的二进制 PCD，或从地图列表选择文件。用 X、Y 边界和高度上限隐藏遮挡，点击「两点测距」依次选择 A、B，查看直线距离、水平距离和高差。 |

移动建图适合短距离、慢速教学演示，未融合 IMU，未做闭环校正。测距使用已载入点的三维坐标，精度受采样、配准和选点影响。发布包不含现场采集的点云。

- [激光雷达教学讲义（PDF）](docs/演示Demo/Demo文档/06_激光雷达.pdf)
- [激光雷达交互演示（HTML）](docs/演示Demo/06_激光雷达.html)，下载后用浏览器打开。

## 从源码构建

Windows x64 使用 Go 1.24.7 或更高版本。Go 后端仅使用标准库，网页资源随程序嵌入。公式排版使用随仓库提供的 [KaTeX 0.16.22](station/web/katex/LICENSE)。

```powershell
Set-Location station
go test ./...
go vet ./...
go build -trimpath -ldflags "-H windowsgui -s -w" -o ..\SensorDemoBench-Mid360-v043.exe .
```

## 目录

| 目录 | 内容 |
| --- | --- |
| `docs/学习资料` | 传感器原理、误差、算法与运行逻辑 |
| `docs/演示Demo` | 每个传感器一个单文件交互演示（纯仿真、离线可用，双击 `00_目录.html` 打开）；`tools/build_devinfo.py` 生成「器件资料」内容；`Demo文档` 为 PDF 版说明 |
| `docs/UI设计` | 屏幕框架与四区布局设计说明 |
| `station` | 当前上位机源码、离线网页和测试 |
| `docs/上位机` | Mid-360 操作说明及历史版 v0.1（Go 宿主 + Edge 应用窗口 + Web 前端）：可执行文件、源码包 `source.zip` 与说明 |
| `docs/硬件设计` | 演示台总体设计、姿态套件电路与硬件在环设计、串口协议 |
| `docs/项目管理` | 项目索引：决策与待办 |

详细说明见 [docs/项目管理/项目索引.md](docs/项目管理/项目索引.md)。
