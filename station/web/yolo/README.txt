单目相机目标识别（Gemini 实机页「单目彩色」视图使用）

yolox_nano.onnx
  来源：Megvii YOLOX 官方发布 0.1.1rc0
  https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx
  许可：Apache License 2.0（LICENSE-YOLOX.txt）
  输入 1×3×416×416，BGR，0～255，按比例缩放后右下补 114；输出 3549×85（4 框回归 + 目标置信度 + COCO 80 类）

ort.wasm.min.js、ort-wasm-simd-threaded.mjs、ort-wasm-simd-threaded.wasm
  来源：onnxruntime-web 1.20.1（npm）
  许可：MIT License（LICENSE-onnxruntime.txt）
  页面以单线程 WebAssembly 方式在本机推理，不联网。
