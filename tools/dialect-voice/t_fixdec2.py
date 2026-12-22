import onnx
from onnx import helper
f='models/q88/onnx/decoder_model_merged_q4f16.onnx'; m=onnx.load(f); g=m.graph
fl=[i.name for i in g.input if i.type.tensor_type.elem_type==1]; have={n.input[0]:n.output[0] for n in g.node if n.op_type=='Cast' and n.input[0] in fl}; print('existing casts',len(have),'float inputs',len(fl))
new={x:have.get(x,x+'_f16') for x in fl}; c=0
def walk(s):
    global c
    for n in s.node:
        for k,i in enumerate(n.input):
            if i in new: n.input[k]=new[i]; c+=1
        for a in n.attribute:
            if a.HasField('g'): walk(a.g)
    for o in s.output:
        if o.name in new: print('passthrough',o.name)
for n in list(g.node):
    for a in n.attribute:
        if a.HasField('g'): walk(a.g)
casts=[helper.make_node('Cast',[x],[new[x]],name='cast_'+x,to=10) for x in fl if x not in have]
old=list(g.node); del g.node[:]; g.node.extend(casts+old); print('renamed',c)
onnx.save(m,f)
import onnxruntime as ort
try: s=ort.InferenceSession(f,providers=['CPUExecutionProvider']); print('loads',len(s.get_inputs()))
except Exception as e: print('ERR',str(e)[:700])
