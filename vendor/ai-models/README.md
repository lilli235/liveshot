# Offline AI models

- `birefnet-lite-compatible.onnx`: BiRefNet-lite ONNX model used by screenshot background removal, MIT. Source weights and browser-oriented graph: https://huggingface.co/CoderViking/birefnet-lite-onnx (quantized locally with ONNX Runtime, then adapted for browser WASM compatibility).
- `inpainting-lama.onnx`: OpenCV LaMa inpainting model, Apache-2.0. Source: https://huggingface.co/opencv/inpainting_lama

Both models run locally in the extension through ONNX Runtime Web. Images are not uploaded.

`birefnet-lite-compatible.onnx` preserves the quantized weights but replaces unsupported ConvInteger nodes with Cast/Sub/Conv/Cast operations. This uses floating-point convolution and may have different performance from native integer kernels.
