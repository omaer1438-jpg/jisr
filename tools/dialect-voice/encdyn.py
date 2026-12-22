# الجزء اللي يسمع: يقبل أي طول صوت، مو ٣٠ ثانية دائمًا
import onnx,os,numpy as np
from onnx import helper as h, numpy_helper as nh
m=onnx.load('models/fast/onnx/encoder_model_q4f16.onnx'); g=m.graph; P='onnx::Add_3331'
i,n=next((i,n) for i,n in enumerate(g.node) if P in n.input); x=[a for a in n.input if a!=P][0]; print(n.op_type,n.name,x)
g.initializer.extend([nh.from_array(np.array([v],dtype=np.int64),k) for k,v in (('dyn_0',0),('dyn_1',1))])
g.node.insert(i,h.make_node('Slice',[P,'dyn_0','dyn_len','dyn_0'],['dyn_pos'],name='dyn_slice'))
g.node.insert(i,h.make_node('Shape',[x],['dyn_len'],name='dyn_shape',start=1,end=2))
for k,a in enumerate(n.input):
    if a==P: n.input[k]='dyn_pos'
g.input[0].type.tensor_type.shape.dim[2].dim_param='frames'; g.output[0].type.tensor_type.shape.dim[1].dim_param='positions'; del g.value_info[:]
os.makedirs('models/dyn/onnx',exist_ok=True); f='models/dyn/onnx/encoder_model_q4f16.onnx'; onnx.save(m,f); print(os.path.getsize(f))
import onnxruntime as ort
A=ort.InferenceSession('models/fast/onnx/encoder_model_q4f16.onnx',providers=['CPUExecutionProvider']); B=ort.InferenceSession(f,providers=['CPUExecutionProvider'])
r=np.random.randn(1,128,3000).astype('f4'); a=A.run(None,{'input_features':r})[0]; b=B.run(None,{'input_features':r})[0]; print('same at 30s',np.abs(a-b).max()); print('10s',B.run(None,{'input_features':r[:,:,:1000]})[0].shape)
