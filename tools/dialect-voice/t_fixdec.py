import onnx,sys
from onnx import TensorProto as T
f='models/q88/onnx/decoder_model_merged_q4f16.onnx'; m=onnx.load(f)
def walk(g):
    for n in g.node:
        if n.op_type=="Cast":
            for at in n.attribute:
                if at.name=="to" and at.i==1 and g is not m.graph: at.i=10
    for n in g.node:
        for a in n.attribute:
            if a.HasField('g'):
                s=a.g; del s.value_info[:]
                print(n.op_type,n.name,[ (o.name,o.type.tensor_type.elem_type) for o in s.output][:4],len(s.output)); walk(s)
del m.graph.value_info[:]; walk(m.graph); print([(n.op_type,list(n.input)[:1],list(n.output)[:1]) for n in m.graph.node][:6], [(n.op_type) for n in m.graph.node])
onnx.save(m,f)
import onnxruntime as ort
try:
    s=ort.InferenceSession(f,providers=['CPUExecutionProvider']); print('loads',len(s.get_inputs()))
except Exception as e: print('ERR',str(e)[:900])
