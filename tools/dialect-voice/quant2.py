import onnx,sys,os
from onnxconverter_common import float16
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer, DefaultWeightOnlyQuantConfig
import warnings; warnings.filterwarnings('ignore')
mode=sys.argv[1]; os.makedirs(f'models/{mode}/onnx',exist_ok=True)
m=onnx.load('dlm/encoder_model.onnx')
if mode=='asym':
    q=MatMulNBitsQuantizer(m,algo_config=DefaultWeightOnlyQuantConfig(block_size=32,is_symmetric=False)); q.process(); m=q.model.model
    m=float16.convert_float_to_float16(m,keep_io_types=True)
elif mode=='q8':
    q=MatMulNBitsQuantizer(m,algo_config=DefaultWeightOnlyQuantConfig(block_size=32,is_symmetric=True,bits=8)); q.process(); m=q.model.model
    m=float16.convert_float_to_float16(m,keep_io_types=True)
onnx.save(m,f'models/{mode}/onnx/encoder_model_q4f16.onnx'); print(mode,os.path.getsize(f'models/{mode}/onnx/encoder_model_q4f16.onnx'))
