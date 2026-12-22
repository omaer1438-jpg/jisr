import onnx,warnings; warnings.filterwarnings('ignore')
from onnxconverter_common import float16
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer, DefaultWeightOnlyQuantConfig
q=MatMulNBitsQuantizer(onnx.load('dlm/decoder_model_merged.onnx'),algo_config=DefaultWeightOnlyQuantConfig(block_size=32,is_symmetric=True,bits=8)); q.process()
onnx.save(float16.convert_float_to_float16(q.model.model,keep_io_types=True),'models/q88/onnx/decoder_model_merged_q4f16.onnx')
