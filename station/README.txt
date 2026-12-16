多传感器演示台 · 上位机 v0.6.0
按仓库根目录 README.md 构建。完整说明见 docs/上位机/上位机说明.md，实机配置见 docs/上位机/Mid-360接入.md 和 docs/上位机/Gemini接入.md。
顶部切换「仿真」与「实机」：仿真含九种传感器（新增气压计、3D ToF）；实机含 Gemini 单目 / 双目相机、Mid-360 激光雷达和 PCD 查看器。
仿真及本地点云查看无需连接硬件。Gemini 需在 exe 同级放 OrbbecSDK 目录（见 Gemini接入.md）。
==========================================

运行
----
双击 SensorDemoBench-v060.exe 即可。程序会用 Windows 自带的 Edge（或已安装的 Chrome）
以「应用窗口」打开界面（无地址栏），关闭窗口后程序自动退出。

· 首次运行如出现 SmartScreen「已保护你的电脑」提示：点「更多信息」→「仍要运行」
  （程序未做数字签名）。
· 全屏展示（演示台大屏）：在 exe 的快捷方式「目标」末尾加上  --kiosk
  按 Alt+F4 退出全屏程序。
· 用默认浏览器打开：加参数  --browser
· 推荐分辨率 1920×1080，最低 1280×720。

界面
----
· 左侧导航：总览 + IMU / 磁力计 / 电子罗盘 / GPS·RTK / 气压计 / 单目 / 双目 / 3D ToF / 激光雷达
· 每个模块四个区：A 原理演示 · B 实时数据 · C 算法流水线 · D 仿真控制
· 模块页右上角「讲解要点」（H）与「器件资料」（I）：右侧抽屉，分 讲解 / 型号 / 结构 / 原理 / 参数 / 使用 六页，
  1–6 切换、Esc 收起。参数已对照数据手册核对（手册在 docs\演示Demo\Demo文档\数据手册）。
· D 区滑块旁的青色小标签是默认值的出处（如「手册 0.0028」），鼠标悬停看完整说明。
· 右上角视图按钮可单独放大某个区；顶部可暂停 / 单步 / 调速 / 切换场景。

各模块里真实在跑的算法
----------------------
· IMU：零偏 + 白噪声误差模型；纯陀螺积分、互补滤波、Madgwick 三种姿态解算并行
· 磁力计：硬铁 / 软铁畸变；9 参数椭球最小二乘拟合 + Jacobi 特征分解求校准矩阵
· 电子罗盘：NED 坐标系倾角补偿航向、磁偏角、磁干扰检测
· GNSS/RTK：卫星几何 DOP 计算、单点误差模型、RTK 浮点→固定状态机、NMEA GGA（含校验和）
· 单目：针孔投影 + 径向畸变、特征点与匹配、对极线 / 极点、棋盘格标定演示、VO 尺度漂移
· 双目：光线追踪渲染左右图，真实 SAD 块匹配（BM）与 4 路径 SGM、左右一致性、亚像素
· 激光雷达：2D 射线投射扫描、运动畸变与去畸变、体素滤波、ToF、点到点 ICP（SVD 闭式解）
· 气压计：BMP280 浮点补偿公式（t_fine）、过采样噪声、IIR 滤波、气压测高公式、天气漂移与 QNH 校正
· 3D ToF：dToF 光子直方图（按 VL53L5CX 手册量程标定）、iToF 四相位测距与折回、双频解相位、置信度与飞点过滤、反投影点云

源码结构（station）
---------------------
main.go        Go 宿主程序（内嵌 web/，本地 HTTP + 应用窗口 + 心跳退出）
web/core.js    公共框架：数学库、画布、控件、页面路由、主循环
web/m_*.js     每个传感器一个模块文件（仿真 + 算法 + 绘制）
web/drawer.js  讲解要点 / 器件资料抽屉
web/devinfo.js 抽屉内容，由 docs/演示Demo/tools/build_station_info.py 生成，请勿手改
重新编译：GOOS=windows GOARCH=amd64 go build -ldflags "-H windowsgui -s -w" -o SensorDemoBench-v060.exe .
开发调试可运行 go run . --server --port 8080，然后访问 http://127.0.0.1:8080/。

mid360.go 接入 Mid-360 UDP，web/mid360.html 和 web/mid360.js 提供实时点云视图。
map.go、motion.go、odometry.go 负责地图写入、跟踪和纯激光 ICP。
pcd.go、web/pcd.html 和 web/pcd.js 提供地图列表、点云查看、裁剪和测距。
web/katex/ 包含离线公式排版库、字体和授权说明。
live.html 是「实机」总入口，左侧选设备，右侧载入对应设备页。
gemini.go、gemini_windows_amd64.go 经 syscall 调用 OrbbecSDK v1.10.37（DLL 放在 exe 同级 OrbbecSDK 目录，不随仓库），
web/gemini.html、gemini.js 提供单目彩色、双目红外、双目深度、三维点云四个视图。
web/gemini_yolo.js 与 web/yolo/ 为单目目标识别（YOLOX-nano，Apache-2.0；onnxruntime-web，MIT），本机推理。
