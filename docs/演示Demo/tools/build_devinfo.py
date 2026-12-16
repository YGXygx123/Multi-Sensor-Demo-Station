# -*- coding: utf-8 -*-
"""
给 docs/演示Demo 下的 5 个 demo 页注入「器件资料」抽屉（型号 / 结构 / 原理 / 参数 / 使用）。
用法：python build_devinfo.py   （在任意目录运行均可；可重复运行，按标记替换，不会重复插入）
内容改这里的 PAGES 字典即可，参数为典型值，以数据手册为准。
"""
import os, re, json

HERE = os.path.dirname(os.path.abspath(__file__))
DEMO_DIR = os.path.dirname(HERE)
START, END = '<!--DEVINFO-START-->', '<!--DEVINFO-END-->'

def flow(*items):
    """结构框图：一行方框 + 箭头"""
    out = []
    for i, it in enumerate(items):
        if i: out.append('<i class="di-ar">→</i>')
        cls = 'di-b hl' if it.startswith('*') else 'di-b'
        out.append(f'<span class="{cls}">{it.lstrip("*")}</span>')
    return '<div class="di-flow">' + ''.join(out) + '</div>'

def kv(rows):
    return '<table class="di-kv">' + ''.join(f'<tr><th>{k}</th><td>{v}</td></tr>' for k, v in rows) + '</table>'

def table(head, rows):
    h = ''.join(f'<th>{c}</th>' for c in head)
    b = ''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in r) + '</tr>' for r in rows)
    return f'<table class="di-t"><thead><tr>{h}</tr></thead><tbody>{b}</tbody></table>'

def steps(items):
    return '<ol class="di-steps">' + ''.join(f'<li>{s}</li>' for s in items) + '</ol>'

def ul(items):
    return '<ul>' + ''.join(f'<li>{s}</li>' for s in items) + '</ul>'

def note(s):
    return f'<p class="di-note">{s}</p>'

PAGES = {}

def src(*items):
    """资料来源（已逐项核对的官方文档）"""
    return '<h4>资料来源（已核对）</h4>' + ul(list(items))

# ---------------------------------------------------------------- 01 IMU
PAGES['01_IMU.html'] = {
 'chip': 'ICM-42688-P',
 'sub': '6 轴 MEMS IMU（3 轴陀螺仪 + 3 轴加速度计）',
 'model': kv([
   ('型号', '<b>ICM-42688-P</b>'),
   ('厂商', 'TDK InvenSense'),
   ('类型', '6 轴 MEMS 运动跟踪器件：3 轴陀螺仪 + 3 轴加速度计，片内温度传感器、2 KB FIFO'),
   ('定位', '面向头显（HMD）、AR/VR 手柄与机器人的高精度消费级 IMU'),
   ('封装', 'LGA-14，2.5 × 3 × 0.91 mm'),
   ('接口', 'SPI 最高 24 MHz（本项目使用）/ I²C 最高 1 MHz / I3C 12.5 MHz'),
   ('芯片 ID', 'WHO_AM_I（0x75）= <code>0x47</code>'),
   ('本项目用法', 'ESP32-S3 经 SPI 读取，200 Hz，INT1 数据就绪中断打时间戳'),
   ('同系列对比', '陀螺噪声 / 零偏温漂：ICM-42688-P 2.8 mdps/√Hz、±5 mdps/°C，在 ICM-40607、ICM-42605、ICM-42686-P 中最好'),
   ('同类型号', 'BMI270（Bosch）、LSM6DSO（ST）；老款 MPU-6050 已不推荐新设计'),
 ]) + note('选型原则：不用 BNO055 / BNO085 这类片内融合芯片，以免把姿态算法藏起来，学生看不到原始数据。') +
 src('TDK InvenSense 数据手册 DS-000347（本次核对 Rev 1.6，2021-06；TDK 官网最新为 Rev 1.8）',
     '产品页：<code>invensense.tdk.com/products/motion-tracking/6-axis/icm-42688-p/</code>'),
 'struct':
   '<h4>芯片内部</h4>' +
   flow('3 轴 MEMS 陀螺<br><small>振动质量块</small>', 'C/V 转换<br><small>+ 解调</small>', '16 位 ADC', '数字滤波<br><small>AAF / UI 滤波</small>', '*数据寄存器 / 2 KB FIFO', 'SPI / I²C / I3C') +
   flow('3 轴 MEMS 加速度计<br><small>弹簧–质量块</small>', 'C/V 转换', '16 位 ADC', '数字滤波', '*数据寄存器 / 2 KB FIFO', 'INT1 / INT2') +
   ul([
     '<b>MEMS 层</b>：陀螺仪的驱动梳齿让质量块持续振动，检测电极感受科氏力；加速度计是三轴弹簧–质量块与差分电容。',
     '<b>ASIC 层</b>：电容–电压转换与解调、16 位 ADC、抗混叠与用户可配低通滤波、温度传感器（用于零偏温漂补偿）。',
     '<b>数字层</b>：数据寄存器、2 KB FIFO（高分辨率格式陀螺 19 位、加计 18 位）、中断引擎、APEX 运动功能（计步、倾斜、敲击、显著运动）、外部时钟输入 CLKIN。',
     '<b>寄存器分 Bank</b>：REG_BANK_SEL（0x76）切换；常用的配置与数据寄存器都在 Bank 0。',
   ]) +
   '<h4>引脚</h4>' +
   table(['引脚', '作用'], [
     ['VDD / VDDIO', '芯片电源 / IO 电源，均为 1.71–3.6 V（本项目都接 3.3 V）'],
     ['CS / SCLK / SDI / SDO', 'SPI 片选、时钟、数据入、数据出（I²C 时复用为 SCL / SDA / AD0）'],
     ['INT1', '数据就绪中断输出 → MCU GPIO'],
     ['INT2 / FSYNC / CLKIN', '第二中断、外部帧同步或外部时钟输入（预留）'],
   ]),
 'principle':
   ul([
     '<b>加速度计</b>：质量块受力相对外壳移动，一侧电容变大、一侧变小，差分电容 ∝ 比力 f = a − g。静止水平时 Z 轴读 +1 g，自由落体读 0。',
     '<b>陀螺仪</b>：质量块沿驱动方向振动（速度 v），旋转时受科氏力 F = −2m(ω × v)，在检测方向产生与 ω 成正比的振动；乘以同相参考并在整数个驱动周期上平均（相敏解调），得到角速度。',
     '<b>姿态</b>：陀螺积分短期准、长期漂；加速度计求倾角长期准、受运动加速度干扰；互补滤波 / Madgwick / 卡尔曼把两者融合。',
   ]) +
   '<div class="di-f">θ̂ = α·(θ̂ + ω·Δt) + (1 − α)·θ<sub>acc</sub>　　τ = α·Δt / (1 − α)，α = 0.99、Δt = 5 ms 时 τ ≈ 0.5 s</div>' +
   note('本页 ① ② ③ 三个视图分别演示这三点；完整推导见学习文档第 1 节与《Demo文档/01_IMU惯性测量单元.pdf》。'),
 'params':
   table(['参数', '典型值 / 可选值', '说明'], [
     ['陀螺量程', '±15.625 / 31.25 / 62.5 / 125 / 250 / 500 / 1000 / 2000 °/s', '本项目 ±2000 °/s'],
     ['陀螺灵敏度', '±2000 °/s：16.4 LSB/(°/s)', '= 32768 ÷ 满量程'],
     ['陀螺噪声密度', '0.0028 °/s/√Hz（@10 Hz）', '100 Hz 带宽总噪声 0.028 °/s-rms'],
     ['陀螺零偏', '初始 ±0.5 °/s；温漂 ±0.005 °/s/°C（0–70 °C）', '即 ±5 mdps/°C，需开机标定'],
     ['加速度量程', '±2 / 4 / 8 / 16 g', '本项目 ±16 g'],
     ['加速度灵敏度', '±16 g：2048 LSB/g', ''],
     ['加速度噪声', 'X/Y 0.65 mg-rms，Z 0.70 mg-rms（100 Hz 带宽）', '约 65 / 70 µg/√Hz'],
     ['输出数据率', '陀螺与加计最高 32 kHz；加计最低 1.5625 Hz', '本项目 200 Hz'],
     ['分辨率', '16 bit；FIFO 高分辨率模式陀螺 19 bit、加计 18 bit', ''],
     ['启动时间', '上电后 1 ms 可读写寄存器；陀螺 30 ms；加计 10 ms', ''],
     ['电流', '6 轴低噪声模式 0.88 mA；仅加计 0.28 mA', ''],
     ['接口', 'SPI 24 MHz / I²C 1 MHz / I3C 12.5 MHz', ''],
     ['供电', 'VDD 1.71–3.6 V，VDDIO 1.71–3.6 V', ''],
     ['工作温度', '−40 ~ +85 °C', ''],
   ]) + note('以上数值已对照 DS-000347 Rev 1.6 核对；量产设计请以 TDK 官网最新版为准。'),
 'usage':
   '<h4>接线（ESP32-S3，本项目分配）</h4>' +
   table(['ICM-42688-P', 'ESP32-S3', '备注'], [
     ['CS', 'GPIO10', 'SPI 片选，低有效'],
     ['SDI（MOSI）', 'GPIO11', ''],
     ['SCLK', 'GPIO12', 'SPI 时钟，器件最高 24 MHz'],
     ['SDO（MISO）', 'GPIO13', ''],
     ['INT1', 'GPIO4', '中断里打 μs 时间戳'],
     ['VDD / VDDIO / GND', '3V3_SENS / 3V3_SENS / GND', '传感器电源单独经磁珠和电容滤波'],
   ]) +
   '<h4>初始化与读数（寄存器均在 Bank 0）</h4>' +
   steps([
     '上电后至少等 1 ms；软复位：DEVICE_CONFIG（0x11）bit0 写 1，再等 1 ms 后才能访问其他寄存器。',
     '读 WHO_AM_I（0x75），应为 <code>0x47</code>。SPI 第一字节的最高位是读写位：1 = 读，0 = 写。',
     '配置量程与 ODR：GYRO_CONFIG0（0x4F）、ACCEL_CONFIG0（0x50），复位值都是 0x06。',
     '开传感器：PWR_MGMT0（0x4E）写 <code>0x0F</code>（陀螺、加计都进低噪声模式）；之后 200 µs 内不要写任何寄存器。陀螺约 30 ms 后输出稳定；陀螺打开后至少保持 45 ms 再关闭。',
     '配置 INT1 为数据就绪中断；中断到来时记录时间戳。',
     '从 ACCEL_DATA_X1（0x1F）连续读 12 字节：ax ay az gx gy gz，每个 16 位，默认高字节在前；温度在 TEMP_DATA1/0（0x1D–0x1E）。',
     '原始值 ÷ 灵敏度 → g（再 × 9.81 得 m/s²）与 °/s；轴向映射到机体系（X 前 / Y 左 / Z 上）；减零偏后送入姿态算法。',
   ]) +
   '<h4>注意事项</h4>' +
   ul([
     '装在板子或转台的<b>旋转中心</b>，丝印标出芯片轴与机体轴；远离螺丝孔、板边和连接器（板弯和焊接应力影响零偏，见 TDK AN-000393）。',
     '开机静止 1–2 秒求陀螺零偏；长时间实验关注温漂，可读片上温度做补偿。',
     '采样率 ≥ 1 kHz 时改用 FIFO 批量读取，避免每个样本都中断 MCU。',
   ]),
}

# ---------------------------------------------------------------- 02 磁力计
PAGES['02_磁力计.html'] = {
 'chip': 'QMC5883L',
 'sub': '3 轴 AMR 磁传感器（GY-271 模块）',
 'model': kv([
   ('型号', '<b>QMC5883L</b>'),
   ('厂商', 'QST 上海矽睿科技'),
   ('类型', '3 轴磁阻式磁传感器，磁阻技术授权自 Honeywell AMR；内置 16 位 ADC、温度补偿'),
   ('封装', 'LGA-16，3 × 3 × 0.9 mm'),
   ('接口', 'I²C 标准 / 快速模式（100 / 400 kHz），7 位地址 <code>0x0D</code>，需外接上拉'),
   ('芯片 ID', '寄存器 0x0D = <code>0xFF</code>'),
   ('航向精度', '1°–2°（经校准）'),
   ('常见模块', 'GY-271（标「HMC5883L」的模块多数实际是 QMC5883L：HMC5883L 地址 0x1E，QMC5883L 0x0D，寄存器完全不同）'),
   ('同类型号', 'QMC5883P（寄存器不同）、IST8310、LIS3MDL、MMC5983MA；HMC5883L 已停产'),
 ]) + src('QST 数据手册《3-Axis Magnetic Sensor QMC5883L》v1.0（2016-02），立创商城 C976032 器件页附件'),
 'struct':
   '<h4>芯片内部</h4>' +
   flow('3 轴 AMR<br>惠斯通电桥', 'MUX', 'PGA<br><small>可编程增益</small>', '16 位 ADC', '信号调理<br><small>校准 / 补偿</small>', '*数据寄存器', 'I²C') +
   flow('SET/RST 驱动', '每次测量前<br>恢复磁化状态', '偏置抵消') +
   ul([
     '<b>传感层</b>：三个互相正交的坡莫合金薄膜电桥，分别感受 X、Y、Z 方向的磁场。',
     '<b>SET/RST 驱动</b>：每次测量前施加自对准磁场恢复磁化状态，配合偏置抵消功能，大多数场合不必每次都重新校准。',
     '<b>辅助模块</b>：NVM（出厂校准参数）、基准、内部时钟、上电复位 POR、温度传感器（用于灵敏度补偿和温度输出）、DRDY 数据就绪引脚。',
     '<b>外围电容</b>：C1 储能电容标称 4.7 µF，陶瓷、低 ESR（建议 &lt; 200 mΩ）；C2 为置位 / 复位电容，接在 SETP 与 SETC 之间（容值按手册参考电路）。',
   ]),
 'principle':
   ul([
     '<b>AMR 磁阻效应</b>：坡莫合金电阻随「磁化方向与电流方向的夹角」变化，四个电阻接成电桥，输出电压 ∝ 该轴磁场。',
     '<b>地磁场</b>：总强度约 25–65 µT，水平分量指磁北，中国东部磁倾角约 45°–60°。',
     '<b>航向</b>：水平放置时 ψ = atan2(m<sub>y</sub>, m<sub>x</sub>)（X 前 Y 左）；倾斜时要先用加速度计做倾角补偿。',
     '<b>校准</b>：硬铁使球心偏移，软铁使球变椭球；m<sub>cal</sub> = W⁻¹(m<sub>raw</sub> − V)。',
   ]) + note('本页 ① 传感原理 用霍尔效应演示「磁场 → 电压」的基本思路，② ③ ④ 分别对应地磁场、校准与干扰；详见《Demo文档/02_磁力计.pdf》。'),
 'params':
   table(['参数', '典型值 / 可选值', '说明'], [
     ['量程', '±2 G / ±8 G', '1 G = 100 µT；地磁约 0.5 G'],
     ['灵敏度', '±2 G：12000 LSB/G；±8 G：3000 LSB/G', '本项目用 ±2 G'],
     ['场分辨率', '2 mG（±2 G，100 点标准差）', '数字分辨率 0.1–1 mG'],
     ['线性度 / 迟滞', '0.1 %FS（±2 G）/ 0.3 %FS', ''],
     ['零点偏置', '±10 mG', ''],
     ['灵敏度温漂', '±0.05 %/°C（−40–85 °C）', '片内已温度补偿'],
     ['输出数据率', '10 / 50 / 100 / 200 Hz', '罗盘推荐 10 Hz 省电'],
     ['过采样 OSR', '512 / 256 / 128 / 64', '越大噪声越小、功耗越高'],
     ['电流', '连续模式 10 Hz：75 / 100 µA（OSR 64 / 512）；200 Hz：450 / 850 µA；待机 3 µA', '测量峰值 2.6 mA'],
     ['供电', 'VDD 2.16–3.6 V，VDDIO 1.65–3.6 V', ''],
     ['上电复位时间', '350 µs', 'POR 后进入待机模式'],
     ['温度输出', '约 100 LSB/°C', '增益已校准、偏置未补偿，只有相对温度可信'],
     ['工作温度', '−40 ~ +85 °C', ''],
   ]) +
   '<h4>寄存器</h4>' +
   table(['地址', '内容'], [
     ['0x00–0x05', 'X / Y / Z 数据，int16 补码，低字节在前'],
     ['0x06', '状态：bit0 DRDY（新数据），bit1 OVL（溢出），bit2 DOR（有数据漏读）'],
     ['0x07–0x08', '温度（相对值）'],
     ['0x09', '控制 1：OSR[7:6]、RNG[5:4]、ODR[3:2]、MODE[1:0]'],
     ['0x0A', '控制 2：bit7 SOFT_RST（软复位）、bit6 ROL_PNT（读指针在 00H–06H 自动回滚）、bit0 INT_ENB（0 = 开启 DRDY 中断引脚，1 = 关闭）'],
     ['0x0B', 'SET/RESET 周期，手册推荐写 0x01'],
     ['0x0D', '芯片 ID，0xFF'],
   ]) +
   table(['0x09 位段编码', '00', '01', '10', '11'], [
     ['MODE', '待机', '连续', '保留', '保留'],
     ['ODR', '10 Hz', '50 Hz', '100 Hz', '200 Hz'],
     ['RNG', '±2 G', '±8 G', '保留', '保留'],
     ['OSR', '512', '256', '128', '64'],
   ]) + note('已对照 QST 数据手册 v1.0 核对。'),
 'usage':
   '<h4>接线（ESP32-S3，本项目分配）</h4>' +
   table(['QMC5883L / GY-271', 'ESP32-S3', '备注'], [
     ['SDA', 'GPIO8', 'I²C 数据，需上拉（芯片本身要求外接上拉；GY-271 模块一般已带）'],
     ['SCL', 'GPIO9', 'I²C 时钟，最高 400 kHz'],
     ['DRDY', 'GPIO7', '数据就绪，高电平保持到数据被读走，可选'],
     ['VCC / GND', '3.3 V / GND', '模块是否支持 5 V 以模块说明为准'],
   ]) +
   '<h4>初始化与读数</h4>' +
   steps([
     '上电后等待 POR 完成（350 µs）；读 0x0D，确认返回 <code>0xFF</code>（不是的话可能是 HMC5883L 或 QMC5883P）。',
     '写 0x0B = <code>0x01</code>（SET/RESET 周期，手册推荐值）。',
     '写 0x09 选择工作模式。本项目用 <code>0x0D</code>：OSR 512、±2 G、200 Hz、连续模式；手册示例是 <code>0x1D</code>（同上但 ±8 G）。磁环境干净选 ±2 G 分辨率更高。',
     '轮询 0x06 的 bit0（或等 DRDY 引脚），数据就绪后从 0x00 连续读 6 字节；一旦开始读数据就进入数据保护，读到 0x05 才会解锁更新。',
     '拼成三个 int16（低字节在前），÷ 12000 × 100 → µT；检查 OVL，溢出时改用 ±8 G 或远离干扰源。',
     '轴向映射到机体系，代入校准参数 V、W⁻¹，再求航向。待机写 0x09 = 0x00；软复位写 0x0A = 0x80。',
   ]) +
   '<h4>校准与安装</h4>' +
   ul([
     '在<b>最终装配状态</b>下做全姿态翻转校准（螺丝、外壳、电池装好之后）；手册指出换新系统或换电池后需要重新校准一次。',
     '手册布局要求：传感器两面都远离含铁磁材料（镍等）的元件，传感器下方及附近各层都不要走铜线。',
     '本项目要求离 MCU 模组、LDO、USB 座、磁珠、电感、电机 ≥ 30 mm。',
     '校准后检查：|m| 接近当地总场强（NOAA 计算器查询），转台每转 90° 航向也变 90°。',
   ]),
}

# ---------------------------------------------------------------- 03 GPS罗盘
PAGES['03_GPS罗盘.html'] = {
 'chip': 'ATGM336H-5N + QMC5883L',
 'sub': 'GNSS 定位模块 + 3 轴磁力计（GPS 罗盘）',
 'model': kv([
   ('GNSS 模块', '<b>ATGM336H-5N</b>（杭州中科微电子，基于第四代低功耗 GNSS SoC <b>AT6558</b>）'),
   ('卫星系统', 'BDS / GPS / GLONASS 单系统或任意组合，并支持 QZSS、SBAS 和 A-GNSS；32 个跟踪通道'),
   ('尺寸 / 封装', '10.1 × 9.7 × 2.4 mm，18 脚邮票孔贴片，0.6 g'),
   ('接口', 'UART（默认 9600 bps，NMEA 0183；配置用中科微 CASIC 协议）+ 1PPS 秒脉冲'),
   ('罗盘部分', '<b>QMC5883L</b> 3 轴磁力计，I²C，详见 02 磁力计页的「器件资料」'),
   ('一体模块', '无人机常用「GPS 罗盘」：GNSS 模块 + 磁力计 + 天线做在一块圆板上，装在桅杆上，箭头指向机头'),
   ('同类型号', 'u-blox M8N / M10、和芯星通 UM220；RTK 级：和芯星通 UM980、u-blox ZED-F9P'),
 ]) +
 '<h4>订货型号（后缀决定支持的系统）</h4>' +
 table(['型号', '定位系统'], [
   ['ATGM336H-5N-11-0', '单 GPS'],
   ['ATGM336H-5N-21-0', '单 BDS'],
   ['ATGM336H-5N-31-0', 'GPS + BDS'],
   ['ATGM336H-5N-51-0', 'GPS + GLONASS'],
   ['ATGM336H-5N-71-0', 'GPS + BDS + GLONASS'],
 ]) +
 src('中科微《BDS/GNSS 全星座定位导航模块 ATGM336H-5N 用户手册》v1.2（2016-07），立创商城附件',
     'QMC5883L：QST 数据手册 v1.0（2016-02）'),
 'struct':
   '<h4>GNSS 接收机内部</h4>' +
   flow('天线<br><small>有源 / 无源</small>', '前置 SAW<br><small>滤波</small>', '射频前端<br><small>三通道，下变频</small>', 'ADC', '基带<br><small>捕获、跟踪</small>', '导航解算', '*UART NMEA / 1PPS') +
   ul([
     '<b>AT6558 单芯片</b>：射频前端、基带和导航解算集成在一颗 SoC 内；模块内含 TCXO 晶振、Flash（支持在线升级）和前置 SAW 滤波器；接无源天线时需在 RF_IN 前外加一级 LNA。',
     '<b>天线</b>：支持有源和无源天线。VCC_RF 脚输出 3.3 V 给有源天线供电，内置天线开路 / 短路检测，短路时限流 50 mA，状态通过 $GPTXT 语句报告。',
     '<b>备份电源</b>：VBAT（1.5–3.6 V）保存 RTC 和 SRAM 中的星历与时间，实现热启动。',
   ]) +
   '<h4>主要引脚</h4>' +
   table(['引脚', '名称', '作用'], [
     ['2 / 3', 'TXD / RXD', 'NMEA 输出 / 配置命令输入'],
     ['4', '1PPS', '秒脉冲，上升沿与 UTC 对齐'],
     ['5', 'ON/OFF', '模块关断控制，低电平有效'],
     ['6', 'VBAT', 'RTC 与 SRAM 后备电源'],
     ['8', 'VCC', '主电源 3.3 V ±10%'],
     ['9', 'nRESET', '复位，低电平有效，不用时悬空'],
     ['11 / 14', 'RF_IN / VCC_RF', '天线输入 / 天线供电输出 3.3 V'],
   ]) +
   '<h4>GPS 罗盘模块整体</h4>' +
   flow('GNSS 模块', 'UART + PPS', '*飞控 / MCU', 'I²C', '磁力计') +
   note('磁力计和 GNSS 做在同一块板上，装在远离电机、电池、电调大电流线的桅杆顶端。'),
 'principle':
   ul([
     '<b>伪距定位</b>：ρᵢ = ‖p − pᵢ‖ + c·δt；未知数 x、y、z、δt，至少 4 颗卫星；钟差 1 µs ≈ 300 m。',
     '<b>DOP</b>：卫星分布越分散，几何精度因子越小，定位误差 ≈ 测距误差 × DOP。',
     '<b>航迹向（COG）</b>：GNSS 速度矢量的方向，噪声 σ<sub>COG</sub> ≈ σ<sub>v</sub> / v，只在运动时有意义。',
     '<b>罗盘航向</b>：磁力计 + 加速度计倾角补偿 + 磁偏角，给出机头朝向，静止时也可用。',
     '<b>组合</b>：静止 / 原地转向靠罗盘；运动时用 COG 校验罗盘、识别磁干扰。',
   ]) + note('详见《Demo文档/03_GPS罗盘.pdf》。'),
 'params':
   '<h4>ATGM336H-5N</h4>' +
   table(['参数', '手册值', '说明'], [
     ['首次定位 TTFF', '冷启动 ≤ 35 s（性能概述写 32 s）；热启动 ≤ 1 s；重捕获 ≤ 1 s', '热启动需 VBAT 保持'],
     ['灵敏度', '冷启动捕获 −148 dBm；热启动 −156 dBm；重捕获 −160 dBm；跟踪 −162 dBm', ''],
     ['定位精度', '2.5 m（CEP50）；规格表写 &lt; 2 m（1σ）', '开阔天空、单点定位'],
     ['测速 / 授时精度', '&lt; 0.1 m/s（1σ）/ &lt; 30 ns（1σ）', ''],
     ['更新率', '默认 1 Hz，最大 10 Hz', ''],
     ['串口', '4800–115200 bps，默认 9600 bps，8N1', '提高更新率前先提高波特率'],
     ['供电', 'VCC 2.7–3.6 V（典型 3.3 V），峰值 100 mA；GPS+BD 典型 &lt; 25 mA', ''],
     ['备份电源', 'VBAT 1.5–3.6 V，约 10 µA', ''],
     ['天线', 'VCC_RF 3.3 V；短路保护电流 50 mA；建议天线增益 15–30 dB', ''],
     ['动态极限', '高度 18000 m，速度 515 m/s，加速度 4 g', ''],
     ['工作温度', '−40 ~ +85 °C', ''],
   ]) +
   '<h4>QMC5883L（罗盘）</h4>' +
   table(['参数', '典型值'], [
     ['量程 / 分辨率', '±2 G 或 ±8 G / 16 bit，场分辨率 2 mG'],
     ['输出数据率', '10–200 Hz'],
     ['航向精度', '1°–2°（校准、倾角补偿后）'],
   ]) + note('已对照中科微用户手册 v1.2 与 QST 数据手册 v1.0 核对。'),
 'usage':
   '<h4>接线（ESP32-S3，本项目分配）</h4>' +
   table(['模块引脚', 'ESP32-S3', '备注'], [
     ['GNSS TXD', 'GPIO18（UART1 RX）', 'NMEA 输出'],
     ['GNSS RXD', 'GPIO17（UART1 TX）', '发配置命令'],
     ['GNSS 1PPS', 'GPIO6', '串 1 kΩ，中断记录上升沿'],
     ['GNSS VBAT', '3 V 纽扣电池', '保存星历，下次热启动'],
     ['磁力计 SDA / SCL', 'GPIO8 / GPIO9', 'I²C'],
     ['VCC / GND', '3.3 V（低纹波 LDO）/ GND', '手册要求纹波 &lt; 50 mVpp'],
   ]) +
   '<h4>使用步骤</h4>' +
   steps([
     '串口 9600 bps 8N1 打开，按行读取（以 <code>$</code> 开头、<code>\\r\\n</code> 结尾）。',
     '校验：<code>$</code> 与 <code>*</code> 之间所有字符异或，结果与 <code>*</code> 后两位十六进制比较。',
     '解析 GGA（经纬高、卫星数、HDOP、定位质量）与 RMC（状态 A/V、地速〔节〕、航迹向、日期）。',
     '定位质量 ≥ 1 才使用位置；地速低于约 1–2 m/s 时不使用航迹向，只用罗盘。',
     '留意天线状态语句：<code>$GPTXT,01,01,01,ANTENNA OK*35</code>（另有 OPEN / SHORT）。',
     '磁力计按 02 页流程读数、校准，再用加速度计做倾角补偿，加当地磁偏角；需要时用 PPS 上升沿把 MCU 时钟对齐到整秒。',
   ]) +
   '<h4>CASIC 配置命令示例</h4>' +
   table(['命令', '作用'], [
     ['<code>$PCAS02,100*1E</code>', '定位更新周期 100 ms（10 Hz）'],
     ['<code>$PCAS01,5*19</code>', '串口波特率改为 115200'],
     ['<code>$PCAS04,3*1A</code>', '工作模式 GPS + BDS'],
   ]) + note('三条命令的校验和已验算正确；参数含义取自 Demo 文档，以中科微《CASIC 多模卫星导航接收机协议规范》为准。') +
   '<h4>注意事项</h4>' +
   ul([
     '天线朝天、头顶无遮挡；室内基本收不到信号，首次定位到室外开阔处静置约 1 分钟。',
     '手册布局要求：模块附近不走高频大幅度数字信号，模块下方整片铺地；天线走线靠近 RF_IN，50 Ω 阻抗匹配。',
     '经纬度格式是「度分」：<code>3000.1234</code> 表示 30°00.1234′，换算十进制度 = 30 + 00.1234 ÷ 60。',
     'GPS 罗盘模块上的箭头必须与机头方向一致，否则航向整体偏一个安装角。',
   ]),
}

# ---------------------------------------------------------------- 04 气压计
PAGES['04_气压计.html'] = {
 'chip': 'BMP280',
 'sub': '数字绝对压力传感器（示例型号，本项目尚未选型）',
 'model': kv([
   ('型号', '<b>BMP280</b>（示例；项目尚未最终选型）'),
   ('厂商', 'Bosch Sensortec'),
   ('类型', '压阻式 MEMS 数字绝对压力传感器 + 温度传感器，BMP180 的后继型号'),
   ('封装', '8 脚金属盖 LGA，2.0 × 2.5 × 0.95 mm，盖上有通气孔'),
   ('接口', 'I²C（最高 3.4 MHz，地址 <code>0x76</code> / <code>0x77</code> 由 SDO 决定）或 SPI（3 / 4 线，最高 10 MHz）'),
   ('芯片 ID', '寄存器 0xD0 = <code>0x58</code>'),
   ('同类型号', 'BME280（加湿度，ID 0x60）、BMP388 / BMP390 / BMP581（噪声更低）、SPL06-001、MS5611、DPS310'),
 ]) + note('BMP280 和 BME280 外观几乎一样，到货先读芯片 ID 区分。') +
 src('Bosch Sensortec 数据手册 BST-BMP280-DS001-26（Rev 1.26，2021-10），bosch-sensortec.com 官网下载'),
 'struct':
   '<h4>芯片内部</h4>' +
   flow('硅膜片 + 真空腔<br><small>压敏电阻电桥</small>', '前端放大', '20 位 ADC<br><small>过采样 ≤ ×16</small>', 'IIR 滤波<br><small>系数 2–16</small>', '*数据寄存器', 'I²C / SPI') +
   flow('温度传感器', '20 位 ADC', '*数据寄存器', '主机做温度 / 压力补偿') +
   ul([
     '<b>压力敏感元件</b>：硅膜片下是密封真空腔，膜片边缘的压敏电阻接成惠斯通电桥。',
     '<b>温度传感器</b>：压阻随温度变化很大，温度用于补偿压力。',
     '<b>NVM</b>：出厂写入 12 个补偿系数 dig_T1–T3、dig_P1–P9，位于 0x88–0x9F（校准区 calib00–25 为 0x88–0xA1），用户不能改写。',
     '<b>数字层</b>：过采样、片内 IIR 滤波、正常 / 强制 / 睡眠三种模式；补偿计算在主机端完成。',
     '<b>金属盖通气孔</b>：外界空气由此进入，不能堵住；其位置也用来尽量减少光照对芯片的影响。',
   ]),
 'principle':
   ul([
     '<b>压阻效应</b>：气压压弯膜片，两个电阻变大、两个变小，电桥输出 ∝ 压力；参考腔为真空，所以测的是绝对压力。',
     '<b>温度补偿</b>：先由原始温度算出 t_fine，再用 t_fine 和 9 个压力系数算出补偿后的气压（Pa）。',
     '<b>测高</b>：h = 44330·[1 − (p/p₀)^(1/5.255)]；近地面约 −12 Pa/m。',
     '<b>相对 vs 绝对</b>：相对高度（以开机为零）可靠；绝对海拔需要当天 QNH，否则受天气影响几十米。',
   ]) + note('详见《Demo文档/04_气压计.pdf》。'),
 'params':
   table(['参数', '手册值', '说明'], [
     ['压力范围', '300–1100 hPa', '约海拔 +9000 m 到 −500 m'],
     ['相对精度', '±0.12 hPa（约 ±1 m）', '700–900 hPa、25–40 °C、VDD 3.3 V'],
     ['绝对精度', '±1.0 hPa（300–1100 hPa、0–65 °C）；−20–0 °C 时 ±1.7 hPa', ''],
     ['温度系数 TCO', '±1.5 Pa/K（约 12.6 cm/K）', '900 hPa、25–40 °C'],
     ['压力噪声', '超高分辨率全带宽 1.3 Pa（11 cm）；最低带宽 0.2 Pa（1.7 cm）', ''],
     ['输出分辨率', '压力 0.16 Pa，温度 0.01 °C', '超高分辨率模式'],
     ['温度精度', '±0.5 °C（25 °C）；±1.0 °C（0–65 °C）', ''],
     ['测量速率', '最高 157 Hz', '过采样 ×1 时'],
     ['电流', '1 Hz 约 2.7 µA；睡眠 0.1 µA；测量峰值 720 µA', ''],
     ['启动时间', '2 ms', '上电到可通信'],
     ['供电', 'VDD 1.71–3.6 V，VDDIO 1.2–3.6 V', ''],
     ['工作温度', '−40 ~ +85 °C', ''],
   ]) +
   '<h4>主要寄存器</h4>' +
   table(['地址', '内容'], [
     ['0x88–0x9F', '补偿系数 dig_T1–T3、dig_P1–P9（只读一次）'],
     ['0xD0', '芯片 ID，0x58'],
     ['0xE0', '软复位，写 0xB6（写其他值无效）'],
     ['0xF3', '状态：measuring、im_update'],
     ['0xF4', 'ctrl_meas：osrs_t[7:5]、osrs_p[4:2]、mode[1:0]'],
     ['0xF5', 'config：t_sb[7:5]、filter[4:2]、spi3w_en[0]'],
     ['0xF7–0xFC', '压力 msb / lsb / xlsb、温度 msb / lsb / xlsb'],
   ]) + note('已对照 BST-BMP280-DS001-26 核对。Demo 文档 PDF 中相对精度条件写作「950–1050 hPa、25 °C」，那是 2012 年初步资料的写法，以正式数据手册为准。'),
 'usage':
   '<h4>接线（I²C）</h4>' +
   table(['BMP280', 'MCU', '备注'], [
     ['SDA / SCL', 'I²C 数据 / 时钟', '需上拉；可与磁力计共用总线'],
     ['SDO', 'GND → 0x76；VDDIO → 0x77', '决定 I²C 地址'],
     ['CSB', 'VDDIO', '接高电平选择 I²C 模式'],
     ['VDD / VDDIO / GND', '3.3 V / 3.3 V / GND', ''],
   ]) +
   '<h4>初始化与读数</h4>' +
   steps([
     '上电等 2 ms；需要时写 0xE0 = <code>0xB6</code> 软复位。读 0xD0 确认为 <code>0x58</code>。',
     '读 0x88–0x9F 共 24 字节，得到 dig_T1–T3、dig_P1–P9（每个 16 位，低字节在前，注意有符号 / 无符号）。',
     '写 0xF5 = <code>0x10</code>（IIR 系数 16，待机 0.5 ms）。',
     '写 0xF4 = <code>0x57</code>（温度 ×2、压力 ×16、正常模式）。这是手册推荐的「室内导航」配置，输出约 26.3 Hz。',
     '<b>一次性</b>连续读 0xF7–0xFC 共 6 字节，保证压力和温度来自同一次测量。',
     '先算温度得 t_fine，再算补偿气压（Pa）；最后换算高度、滤波或与加速度计融合。工程上推荐用 Bosch 官方驱动（BMP2_SensorAPI）的整数版补偿。',
   ]) +
   '<h4>注意事项</h4>' +
   ul([
     '开机时把当前气压设为 p₀，做相对高度最可靠。',
     '手册提醒：工作时芯片对光敏感（硅的光电流），避免强光照射；不要让液体直接接触器件。',
     '避开气流（风扇、螺旋桨下洗）：可盖防风海绵，但不要堵死通气孔；远离发热元件，测量前等待热平衡。',
   ]),
}

# ---------------------------------------------------------------- 05 3D ToF
PAGES['05_3D-ToF相机.html'] = {
 'chip': 'VL53L5CX（dToF）· IMX556（iToF）',
 'sub': '两类代表器件：8×8 多区 dToF 测距传感器与 VGA iToF 深度图像传感器（示例型号，本项目尚未选型）',
 'model':
   '<h4>dToF 示例：ST VL53L5CX</h4>' +
   kv([
     ('型号', '<b>VL53L5CX</b>'),
     ('厂商', 'STMicroelectronics'),
     ('类型', '多区直接飞行时间（dToF）测距传感器，4×4 或 8×8 个区，每区可测多个目标'),
     ('封装', '光学 LGA-16，6.4 × 3.0 × 1.5 mm'),
     ('接口', 'I²C 400 kHz – 1 MHz，地址 <code>0x52</code>（8 位写法；7 位为 0x29），可用 API 改地址'),
     ('驱动', '必须用 ST 的 ULD（Ultra Lite Driver）API；初始化时向芯片下载约 84 KB 固件'),
     ('同类 / 升级', 'VL53L8CX（抗环境光更强）、VL53L7CX（视场 90°）、VL53L1X（单区）'),
   ]) +
   '<h4>iToF 示例：Sony IMX556PLR</h4>' +
   kv([
     ('型号', '<b>IMX556PLR</b>（Sony DepthSense）'),
     ('类型', '背照式 CW-iToF 深度图像传感器，CAPD 像素按相位分配光电子'),
     ('分辨率', '640 × 480（VGA），像素 10 µm，1/2 英寸'),
     ('组成相机', '需外配镜头、窄带滤光片和 850 / 940 nm VCSEL 照明，通常经 MIPI CSI-2 接主控'),
     ('典型产品', 'LUCID Helios、Seeed DepthEye 等工业 / 开发者 ToF 相机'),
   ]) + note('Sony 未公开 IMX556 完整数据手册，以上参数来自 LUCID、Seeed、FRAMOS 等模组厂商资料，不同资料在帧率、快门类型上有出入。') +
   src('ST 数据手册 DS13754（本次核对 Rev 2，2021-08）与用户手册 UM2884（Rev 7，2025-08）',
       'LUCID《Sony DepthSense 3D Sensor Explained》、FRAMOS IMX556PLR-C 产品页、Seeed DepthEye 产品资料'),
 'struct':
   '<h4>VL53L5CX 内部</h4>' +
   flow('940 nm VCSEL<br><small>垂直腔面发射激光</small>', '衍射光学元件 DOE<br><small>扩成方形视场</small>', '目标') +
   flow('接收镜头 + DOE', 'SPAD 阵列<br><small>单光子雪崩二极管</small>', 'TDC + 直方图', '低功耗 MCU<br><small>运行固件</small>', '*每区距离 / 状态', 'I²C') +
   ul([
     '<b>发射端</b>：VCSEL 发出纳秒级红外脉冲；照明视场 50° × 50°（75% 强度）/ 65° × 65°（10% 强度）。',
     '<b>接收端</b>：镜头把各方向的回光成像到 SPAD 阵列的不同区域，每个区域对应一个测距区。',
     '<b>处理</b>：TDC 记录光子到达时间，累积成直方图；固件找峰、做多目标检测，并补偿盖板玻璃串扰（60 cm 以外基本不受影响）。',
     '<b>引脚</b>：AVDD 2.8 / 3.3 V、IOVDD 1.8 / 2.8 / 3.3 V、SDA、SCL、LPn（拉低关闭 I²C 通信）、INT（数据就绪）、I2C_RST（只复位 I²C，不复位传感器）。',
   ]) +
   '<h4>iToF 相机（如 IMX556 方案）</h4>' +
   flow('VCSEL 照明<br><small>调制 10–100 MHz</small>', '镜头 + 窄带滤光片', 'iToF 像素阵列<br><small>四相位积分</small>', '相位 → 深度<br><small>+ 标定补偿</small>', '*深度图 / 幅度图', 'MIPI / USB'),
 'principle':
   ul([
     '<b>dToF</b>：d = c·t / 2；1 ns ↔ 15 cm，所以要用 SPAD + TDC 计时，并累积成千上万个脉冲成直方图。',
     '<b>多区</b>：接收镜头把 45° × 45° 视场分成 4×4 或 8×8 份，每份独立出一个距离；8×8 时相邻区约相隔 5.6°。',
     '<b>iToF</b>：用调制光的相位 φ 测距，d = c·φ/(4πf)；分辨率高，但有模糊距离 c/(2f)（20 MHz 时 7.5 m），常用双频解相位。',
     '<b>点云</b>：已知每个像素 / 区的视线方向，径向距离换算成 Z 后按 X = (u − cx)·Z/fx、Y = (v − cy)·Z/fy 反投影。',
   ]) + note('本页 ① ② ③ 视图依次演示 dToF、iToF 与点云；详见《Demo文档/05_3DToF相机.pdf》。'),
 'params':
   '<h4>VL53L5CX</h4>' +
   table(['参数', '手册值', '说明'], [
     ['分区', '4×4 或 8×8', ''],
     ['视场角', '45° × 45°（对角 63°）', '可由软件缩小'],
     ['测距范围', '每区 2–400 cm', ''],
     ['最大量程（暗环境）', '4×4 @30 Hz：白色目标 4.0 m；8×8 @15 Hz：白色目标 3.5 m（角区 3.1 m）', '88% 反射率，90% 检出率'],
     ['最大量程（5 klux 环境光）', '4×4：白色目标约 1.7 m；8×8：约 1.1 m', '灰色目标更短'],
     ['测距精度', '201–4000 mm：±4–5%（暗环境）', '20–200 mm：±15 mm'],
     ['帧率', '4×4：1–60 Hz；8×8：1–15 Hz（默认 1 Hz）', ''],
     ['光源', '940 nm VCSEL', ''],
     ['供电', 'AVDD 2.8 或 3.3 V；IOVDD 1.8 / 2.8 / 3.3 V', '上电时 IOVDD 应与 AVDD 同时或在其之后'],
     ['工作温度', '−30 ~ +85 °C', ''],
   ]) +
   '<h4>IMX556PLR（模组资料）</h4>' +
   table(['参数', '典型值'], [
     ['分辨率 / 像素', '640 × 480 / 10 µm，1/2 英寸'],
     ['帧率', '全分辨率最高约 60 fps（每帧 4 相位，依模组而定）'],
     ['工作距离', '取决于照明与镜头，模组常见 0.3–6 m'],
     ['接口', 'MIPI CSI-2（传感器）；相机常为 USB / GigE'],
   ]) + note('VL53L5CX 数值已对照 DS13754 Rev 2 与 UM2884 Rev 7 核对。'),
 'usage':
   '<h4>VL53L5CX 接线（ESP32-S3 示例）</h4>' +
   table(['VL53L5CX', 'MCU', '备注'], [
     ['SDA / SCL', 'I²C 数据 / 时钟', 'SCL 需上拉到 IOVDD（手册参考 2.2 kΩ）；固件约 84 KB，建议 1 MHz'],
     ['LPn', 'GPIO（高电平）', '拉低时关闭 I²C 通信，多颗器件可借此逐个改地址；需 47 kΩ 上拉'],
     ['INT', 'GPIO', '数据就绪中断（三态输出），需 47 kΩ 上拉到 IOVDD'],
     ['I2C_RST', 'GPIO 或接地', '初始化时保持 0；翻转只复位 I²C 通信'],
     ['AVDD / IOVDD / GND', '3.3 V / 3.3 V / GND', '电容尽量靠近模块'],
   ]) +
   '<h4>使用步骤（ULD API，UM2884）</h4>' +
   steps([
     '上电：IOVDD、AVDD、LPn 置高，I2C_RST 置 0。',
     '<code>vl53l5cx_is_alive()</code> 检查器件在线。',
     '<code>vl53l5cx_init()</code>：经 I²C 把约 84 KB 固件拷进传感器并启动。',
     '<code>vl53l5cx_set_resolution()</code> 先设分辨率（8×8），再 <code>vl53l5cx_set_ranging_frequency_hz()</code> 设帧率（8×8 最高 15 Hz）；默认是 Autonomous 低功耗模式，可改为 Continuous。',
     '<code>vl53l5cx_start_ranging()</code>，轮询 <code>vl53l5cx_check_data_ready()</code> 或等 INT，再 <code>vl53l5cx_get_ranging_data()</code>。',
     '按 <code>target_status</code> 过滤：5 为 100% 可信；6、9 约 50% 可信；其他低于 50%。取 <code>distance_mm[]</code>。',
     '按各区视线方向反投影成点云，或直接做避障判断。',
   ]) +
   '<h4>iToF 深度相机（主机端）</h4>' +
   steps([
     '相机经 USB / GigE / MIPI 接主机，厂商 SDK 完成相位解算与标定补偿。',
     '读取深度图（mm）、幅度 / 置信度图、点云（XYZ）。',
     '预处理：置信度阈值 → 去飞点（边缘跳变检测）→ 时域 / 空域滤波；再做分割、平面拟合、体积计算或 SLAM。',
   ]) +
   '<h4>注意事项</h4>' +
   ul([
     '前面加盖板玻璃时要按 ST 指南做串扰校准，否则近处出现假目标。',
     '强阳光下量程明显缩短（5 klux 时 8×8 白色目标只有约 1.1 m）；黑色、透明、镜面物体回波弱，注意看状态和信号强度。',
     '镜头保持清洁；多台 ToF 同时工作可能互相干扰，需分时或错开视场。',
   ]),
}

# ---------------------------------------------------------------- 07 单目相机
PAGES['07_单目相机.html'] = {
 'chip': '奥比中光 Gemini · 彩色镜头',
 'sub': '单目 RGB 相机：用 Gemini 上的彩色镜头，电脑里是一个免驱 USB 摄像头（UVC）',
 'model': kv([
   ('型号', '<b>奥比中光 Gemini</b> 的彩色相机模组（轮趣科技称 Gemini Pro，维特智能称 Gemini Pro Plus，同一款）'),
   ('厂商', '奥比中光科技集团（Orbbec）'),
   ('类型', '单目彩色相机，USB UVC 免驱，输出 MJPG'),
   ('USB 设备号', '<code>2BC5:0511</code>（彩色），本身是 USB 2.0 模组，经相机内部集线器与深度模组共用一根线'),
   ('本项目用法', '只读彩色流就是单目；同一台相机的深度部分见 08 双目相机'),
 ]) +
 note('单目只有一个视角，能拍、能识别，但单张图得不到距离。') +
 src('维特智能 Gemini Pro Plus 说明书（语雀）', '奥比中光 SDK 1.10.37 实测读取（2026-12-15）'),
 'struct':
   '<h4>成像链路</h4>' +
   flow('镜头', '图像传感器<br><small>逐行读出</small>', '图像处理<br><small>去马赛克 / 白平衡 / 降噪</small>', 'MJPG 压缩', '*USB UVC', '电脑') +
   '<h4>在相机正面的位置</h4>' +
   table(['标注', '部件', '作用'], [
     ['RGB', '彩色相机', '即单目：在中线右侧 10 mm，离右红外相机 10 mm'],
     ['IR ×2', '左右红外相机', '属于双目（深度）部分，与单目无关'],
     ['LDM / IR FLOOD / LDP', '激光投射模组 / 红外泛光灯 / 激光保护传感器', '属于双目（深度）部分'],
   ]),
 'principle':
   ul([
     '<b>针孔成像</b>：相机坐标系中的点 (X, Y, Z) 投到像素 (u, v)，fx、fy、cx、cy 叫内参。',
     '<b>近大远小</b>：物体在图上的高度 = fy × 实际高度 ÷ 距离，距离翻倍，图上缩小一半。',
     '<b>单目测不出距离</b>：公式里除以了 Z，一个像素只对应一条射线；大而远和小而近拍出来一样，叫尺度不确定。要距离只能靠已知尺寸、地面假设、运动或其他传感器。',
     '<b>畸变</b>：真实镜头会把直线拍弯，边缘最明显；用畸变系数描述，可标定后校正。',
   ]) +
   '<div class="di-f">u = fx·X/Z + cx　　v = fy·Y/Z + cy　　图像高度 = fy·H / Z</div>' +
   note('本页 ① ② ③ 三个视图分别演示针孔成像、畸变与标定、单目的局限。'),
 'params':
   table(['参数', '数值', '说明'], [
     ['分辨率', '最高 1920×1080 @ 30 fps', '演示用 640×480 MJPG @ 30 fps'],
     ['视场角', '水平 71.5°，垂直 56.7°', '规格书；按 4:3 画面给出'],
     ['内参（640×480 实测）', 'fx = fy = 454.74，cx = 326.17，cy = 246.52', '比按视场推算的 445 px 大约 2%'],
     ['畸变（实测）', 'k1 = 0.042，k2 = −0.064，p1 = 0.0003，p2 = −0.0004', '系数很小，边缘直线基本不弯；SDK 顺序 k1…k6、p1、p2，OpenCV 需重排'],
     ['接口', 'USB UVC，免驱', '与深度共用一根 USB 3.0 Type-C 线'],
   ]),
 'usage':
   steps([
     '用支持 USB 3.0 的 Type-C 线把相机直插电脑 USB 3.0 口，不经集线器。',
     '彩色镜头免驱：Windows 设备管理器"照相机"下出现 USB Camera 即可。',
     '在上位机中打开相机页，彩色画面就是单目画面。',
     '需要精确内参时读取 SDK 出厂参数；换分辨率后内参按比例缩放，或用棋盘格重新标定（重投影误差 &lt; 0.5 px 为好）。',
   ]) +
   '<h4>注意事项</h4>' +
   ul([
     '使用前关闭系统相机应用等占用摄像头的程序。',
     '彩色镜头和红外镜头位置不同，彩色图上的像素坐标不能直接拿去深度图取值，需先做深度对齐彩色。',
   ]),
}

# ---------------------------------------------------------------- 08 双目相机
PAGES['08_双目相机.html'] = {
 'chip': '奥比中光 Gemini · 双目结构光',
 'sub': '主动双目深度相机：两个红外相机 + 激光散斑投射 + 片内深度计算，直接输出深度图',
 'model': kv([
   ('型号', '<b>奥比中光 Gemini</b>（轮趣科技称 Gemini Pro，维特智能称 Gemini Pro Plus，同一款）'),
   ('厂商', '奥比中光科技集团（Orbbec）'),
   ('类型', '双目结构光深度相机，另带一个彩色镜头（见 07 单目）'),
   ('设备内部型号', 'SV1301S_U3，固件 RD3018（SDK 读取）'),
   ('USB 设备号', '深度 <code>2BC5:0614</code>（USB 3.0，需驱动），彩色 <code>2BC5:0511</code>'),
   ('深度芯片', 'MX6000，片内完成匹配与深度计算'),
   ('协议 / 驱动', '深度走 OpenNI 2.0；奥比中光 OpenNI 驱动 4.3.0.22，SDK 用 v1（v2 不支持此款）'),
 ]) +
 note('结构上是双目（两个红外相机），功能上是深度相机（直接输出深度图），电脑不用再算深度。') +
 src('维特智能 Gemini Pro Plus 说明书与尺寸图（语雀）', '奥比中光 SDK 1.10.37 实测读取（2026-12-15）'),
 'struct':
   '<h4>正面部件（从左到右，对照厂家尺寸图）</h4>' +
   table(['标注', '部件', '作用'], [
     ['IR', '左红外相机', '双目的"左眼"'],
     ['IR FLOOD', '红外泛光灯', '均匀照亮场景，暗处的红外画面也清楚'],
     ['LDP', '激光保护传感器', '有东西贴得太近时关闭激光，保护眼睛'],
     ['LDM', '激光投射模组', '打随机红外散斑，给无纹理表面"贴花纹"'],
     ['RGB', '彩色相机', '即 07 单目，与测距无关'],
     ['IR', '右红外相机', '双目的"右眼"，与左红外相机相距 40 mm'],
   ]) +
   '<h4>数据链路</h4>' +
   flow('LDM 投射散斑', '两个 IR 相机采集', '*MX6000 匹配 + 三角测量', '16 位深度图（mm）', 'USB 3.0', '电脑：显示 / 点云') +
   '<h4>关键尺寸</h4>' +
   kv([
     ('基线 B', '<b>40.00 mm</b>（两个红外相机中心距）'),
     ('模组外形', '65.30 × 22.70 mm'),
     ('安装孔', '2 × Φ2.30 mm，孔距 54.99 mm'),
   ]),
 'principle':
   ul([
     '<b>三角测量</b>：两个相机相距 B，同一点在两个视角的横向位置差叫视差 d；点越近 d 越大。',
     '<b>主动结构光</b>：白墙等无纹理表面找不到对应点，激光投射模组打上随机散斑后就能匹配。',
     '<b>本机做法</b>：按厂家说明书，芯片把当前红外散斑图与出厂存储的参考散斑图匹配，得到偏移量后按三角法换算深度；实机只输出一路红外图，左右原图需用本页仿真演示。',
     '<b>误差随距离平方增长</b>：距离翻倍，误差变为 4 倍；太近时视差超出搜索范围测不出。',
     '<b>深度 ≠ 直线距离</b>：深度是沿光轴的 Z，画面越靠边直线距离越大（R = Z / cos θ）。',
     '<b>深度图转点云</b>：X = (u − cx)·Z / fx，Y = (v − cy)·Z / fy。',
   ]) +
   '<div class="di-f">Z = f·B / d　　ΔZ = Z² / (f·B) · Δd</div>' +
   note('按 1 m 处 ±5 mm、B = 40 mm、f ≈ 950 px（1280×800）反推，匹配精度约 0.19 px。'),
 'params':
   table(['参数', '数值', '说明'], [
     ['测量范围', '0.25～2.5 m', '规格书'],
     ['精度', '1 m 处 ±5 mm；2 m 约 ±2 cm；2.5 m 约 ±3 cm', '后两项按平方规律推算'],
     ['深度视场角', '水平 67.9°，垂直 45.3°', '比彩色略窄'],
     ['深度分辨率', '最高 1280×800 @ 30 fps；640×400 可 60 fps', 'USB 2.0 下 1280×800 仅约 7 fps'],
     ['实测帧率', '640×400 约 29.6 fps，1280×800 约 29.5 fps', 'USB 3.0，2026-12-15'],
     ['深度内参（640×400 实测）', 'fx = fy = 477.48，cx = 324.73，cy = 200.89', 'SDK 返回畸变系数全为 0'],
     ['接口 / 功耗', 'USB 3.0 Type-C，供电和数据共用；&lt; 2.2 W', '无需外接电源'],
     ['工作温度', '10～40 ℃', '规格书'],
   ]),
 'usage':
   steps([
     '用支持 USB 3.0 的 Type-C 线直插电脑 USB 3.0 口（不要经集线器）。',
     '设备管理器中 ORBBEC Depth Sensor 带感叹号（代码 28）时，安装奥比中光 OpenNI 驱动（实测 4.3.0.22），无需重启。',
     '打开上位机相机页：深度图红近蓝远、黑色为未测到，点击任意位置显示该点距离；可切换三维点云并拖动旋转。',
     '厂家查看工具 OrbbecViewer 可同时查看彩色、深度、红外三路图像，用于检查相机好坏。',
   ]) +
   '<h4>注意事项</h4>' +
   ul([
     '深度端速度不足（经 USB 2.0 集线器）时帧率明显下降，换口直连。',
     '太近（&lt; 0.25 m）、黑色吸光、镜面、玻璃、阳光直射处会出现空洞。',
     '彩色与深度未对齐时，点云按距离着色；贴真实颜色需深度对齐彩色。',
   ]),
}

TABS = [('model', '型号'), ('struct', '结构'), ('principle', '原理'), ('params', '参数'), ('usage', '使用')]

CSS = r'''
<style id="devinfo-style">
.di-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .2s;z-index:1000}
.di-mask.open{opacity:1;pointer-events:auto}
.di-drawer{position:fixed;top:0;right:0;bottom:0;width:min(640px,94vw);background:var(--panel,#182029);color:var(--text,#e6edf3);border-left:1px solid var(--border,#2a3542);box-shadow:-12px 0 30px rgba(0,0,0,.55);transform:translateX(103%);transition:transform .25s;z-index:1001;display:flex;flex-direction:column;font-family:"Microsoft YaHei","PingFang SC",sans-serif;font-size:14px;line-height:1.7}
.di-drawer.open{transform:none}
.di-head{display:flex;align-items:flex-start;gap:12px;padding:14px 18px 8px;border-bottom:1px solid var(--border,#2a3542)}
.di-head h2{margin:0;font-size:18px;line-height:1.4}
.di-head .di-sub{color:var(--muted,#8b98a5);font-size:13px}
.di-head .di-x{margin-left:auto;flex:none;background:transparent;color:var(--text,#e6edf3);border:1px solid var(--border,#2a3542);border-radius:6px;padding:3px 10px;cursor:pointer;font:inherit;font-size:13px}
.di-head .di-x:hover{border-color:var(--c1,#4ea1ff);color:var(--c1,#4ea1ff)}
.di-tabs{display:flex;gap:6px;padding:10px 18px;border-bottom:1px solid var(--border,#2a3542)}
.di-tabs button{flex:1;background:var(--bg,#0f1419);color:var(--muted,#8b98a5);border:1px solid var(--border,#2a3542);border-radius:6px;padding:6px 0;cursor:pointer;font:inherit;font-size:14px}
.di-tabs button b{font-family:Consolas,monospace;font-weight:400;opacity:.7;margin-right:4px}
.di-tabs button:hover{color:var(--text,#e6edf3)}
.di-tabs button.on{background:var(--c1,#4ea1ff);border-color:var(--c1,#4ea1ff);color:#0f1419;font-weight:600}
.di-body{flex:1;overflow-y:auto;padding:12px 18px 18px}
.di-sec{display:none}.di-sec.on{display:block}
.di-sec h4{margin:14px 0 6px;font-size:14.5px;color:var(--c1,#4ea1ff)}
.di-sec h4:first-child{margin-top:2px}
.di-sec ul,.di-sec ol{margin:6px 0;padding-left:22px}
.di-sec li{margin:3px 0}
.di-sec code{font-family:Consolas,monospace;background:var(--bg,#0f1419);border:1px solid var(--border,#2a3542);border-radius:4px;padding:0 4px;font-size:12.5px}
.di-sec small{color:var(--muted,#8b98a5);font-size:11.5px}
.di-kv,.di-t{width:100%;border-collapse:collapse;margin:6px 0 4px;font-size:13.5px}
.di-kv th{width:96px;text-align:left;vertical-align:top;color:var(--muted,#8b98a5);font-weight:400;padding:6px 8px 6px 0;border-bottom:1px solid var(--border,#2a3542);white-space:nowrap}
.di-kv td{padding:6px 0;border-bottom:1px solid var(--border,#2a3542)}
.di-t th{text-align:left;color:var(--muted,#8b98a5);font-weight:400;padding:5px 8px;border-bottom:1px solid var(--border,#2a3542);white-space:nowrap}
.di-t td{padding:5px 8px;border-bottom:1px solid var(--border,#2a3542);vertical-align:top}
.di-t tbody tr:nth-child(odd) td{background:rgba(255,255,255,.025)}
.di-flow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0}
.di-b{display:inline-block;text-align:center;border:1px solid var(--border,#2a3542);background:var(--bg,#0f1419);border-radius:6px;padding:4px 10px;font-size:13px;line-height:1.35}
.di-b.hl{border-color:var(--c1,#4ea1ff);background:rgba(78,161,255,.12)}
.di-ar{color:var(--muted,#8b98a5);font-style:normal}
.di-steps li::marker{color:var(--c1,#4ea1ff);font-weight:600}
.di-f{font-family:Consolas,"Cambria Math",monospace;background:var(--bg,#0f1419);border-left:3px solid var(--c1,#4ea1ff);padding:6px 12px;margin:8px 0;border-radius:0 6px 6px 0}
.di-note{color:var(--muted,#8b98a5);font-size:12.5px;margin:8px 0 0}
.di-foot{padding:6px 18px;border-top:1px solid var(--border,#2a3542);color:var(--muted,#8b98a5);font-size:12px}
</style>
'''

JS = r'''
<script>
(function(){
  var D = __DATA__;
  var TABS = __TABS__;
  var mask = document.createElement('div'); mask.className = 'di-mask';
  var dr = document.createElement('aside'); dr.className = 'di-drawer'; dr.setAttribute('aria-label','器件资料');
  var tabsHtml = TABS.map(function(t,i){return '<button data-k="'+t[0]+'"><b>'+(i+1)+'</b>'+t[1]+'</button>';}).join('');
  var secHtml = TABS.map(function(t){return '<section class="di-sec" data-k="'+t[0]+'">'+D[t[0]]+'</section>';}).join('');
  dr.innerHTML = '<div class="di-head"><div><h2>器件资料 · '+D.chip+'</h2><div class="di-sub">'+D.sub+'</div></div><button class="di-x" title="Esc">收起 ✕</button></div>'
    + '<div class="di-tabs">'+tabsHtml+'</div><div class="di-body">'+secHtml+'</div>'
    + '<div class="di-foot">快捷键：I 打开 / 关闭 · 1–5 切换标签 · Esc 关闭　|　参数为典型值，以数据手册为准</div>';
  document.body.appendChild(mask); document.body.appendChild(dr);
  function show(k){
    dr.querySelectorAll('.di-tabs button').forEach(function(b){b.classList.toggle('on', b.getAttribute('data-k')===k);});
    dr.querySelectorAll('.di-sec').forEach(function(s){s.classList.toggle('on', s.getAttribute('data-k')===k);});
    dr.querySelector('.di-body').scrollTop = 0;
  }
  function isOpen(){return dr.classList.contains('open');}
  function toggle(v){ var o = (v===undefined) ? !isOpen() : v; dr.classList.toggle('open', o); mask.classList.toggle('open', o); }
  show('model');
  dr.querySelectorAll('.di-tabs button').forEach(function(b){ b.addEventListener('click', function(){ show(b.getAttribute('data-k')); }); });
  dr.querySelector('.di-x').addEventListener('click', function(){ toggle(false); });
  mask.addEventListener('click', function(){ toggle(false); });
  // 页头按钮：复制「讲解要点」按钮的样式，放在它左边
  var ref = Array.prototype.filter.call(document.querySelectorAll('header button, .hbtns button, button'), function(b){ return /讲解要点/.test(b.textContent) && !b.closest('.di-drawer'); })[0];
  var btn;
  if (ref) { btn = ref.cloneNode(false); btn.removeAttribute('id'); ref.parentNode.insertBefore(btn, ref); }
  else { btn = document.createElement('button'); btn.style.cssText = 'position:fixed;top:8px;right:120px;z-index:999'; document.body.appendChild(btn); }
  btn.textContent = '器件资料 ▸'; btn.title = '型号 / 结构 / 原理 / 参数 / 使用（快捷键 I）'; btn.classList.add('di-open');
  btn.addEventListener('click', function(e){ e.stopPropagation(); toggle(); });
  window.addEventListener('keydown', function(e){
    var t = e.target && e.target.tagName;
    if (t === 'INPUT' && e.target.type !== 'range' || t === 'TEXTAREA' || t === 'SELECT') return;
    if ((e.key === 'i' || e.key === 'I') && !e.ctrlKey && !e.metaKey && !e.altKey) { toggle(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!isOpen()) return;
    if (e.key === 'Escape') { toggle(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.key >= '1' && e.key <= '5') { show(TABS[+e.key-1][0]); e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
})();
</script>
'''

def build(fname, data):
    path = os.path.join(DEMO_DIR, fname)
    s = open(path, encoding='utf-8').read()
    s = re.sub(re.escape(START) + r'.*?' + re.escape(END) + r'\n?', '', s, flags=re.S)
    payload = {k: data[k] for k in ('chip', 'sub') + tuple(k for k, _ in TABS)}
    js = JS.replace('__DATA__', json.dumps(payload, ensure_ascii=False).replace('</', '<\\/')) \
           .replace('__TABS__', json.dumps(TABS, ensure_ascii=False))
    block = START + CSS + js + END + '\n'
    idx = s.rfind('</body>')
    assert idx > 0, fname
    s = s[:idx] + block + s[idx:]
    open(path, 'w', encoding='utf-8').write(s)
    print('injected', fname)

if __name__ == '__main__':
    for f, d in PAGES.items():
        build(f, d)
