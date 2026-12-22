# تركيب النموذج الحالي السريع + أوزان نموذج اللهجات (٨ بت)
import onnx,re,numpy as np,sys
from onnx import numpy_helper as nh
from uses import inits,nodes
B=onnx.load('base/decoder_model_merged_q4f16.onnx'); D=onnx.load('models/q88/onnx/decoder_model_merged_q4f16.onnx')
DI=inits(D); src={}
for b,n in nodes(D):
    p=re.sub(r'_Q\d$','',n.name)
    if n.op_type=='MatMulNBits': src[('mm',p)]=n
    elif n.op_type=='LayerNormalization':
        q=p.rsplit('/',1)[0]; src[('lnw',q)]=n.input[1]; src[('lnb',q)]=n.input[2]
    elif n.op_type=='Add':
        for i in n.input:
            if i in DI and DI[i].data_type in(1,10) and len(DI[i].dims)==1 and DI[i].dims[0]>1: src[('bias',p)]=i
    elif n.op_type=='Gather' and n.input[0] in DI and len(DI[n.input[0]].dims)==2: src[('emb',p)]=n.input[0]
BI=inits(B); done=set(); new={}
for b,n in nodes(B):
    p=re.sub(r'_Q\d$','',n.name)
    if n.op_type=='MatMulNBits':
        s=src[('mm',p)]; old=list(n.input); assert len(s.input)==3,(list(s.input))
        for k in (1,2): new[s.input[k]]=DI[s.input[k]]; done.add(old[k])
        done.update(old[3:]); del n.input[1:]; n.input.extend(s.input[1:3]); del n.attribute[:]; n.attribute.extend(s.attribute); continue
    for k,i in enumerate(n.input):
        if i not in BI or BI[i].data_type not in(1,10) or int(np.prod(BI[i].dims or [1]))<=1: continue
        if n.op_type=='Gather': key=('emb',p)
        elif n.op_type=='Transpose': done.add(i); continue   # نفس مصفوفة الكلمات
        elif n.op_type=='Slice' and 'embed_positions' in p: key=('emb','/model/decoder/embed_positions/Gather')
        elif 'layer_norm' in p: key=('lnw' if n.op_type=='Mul' else 'lnb',p.rsplit('/',1)[0]); assert n.op_type in('Mul','Add'),(n.op_type,p)
        else: key=('bias',p)
        t=DI[src[key]]; assert list(t.dims)==list(BI[i].dims) and t.data_type==BI[i].data_type,(i,t.dims,BI[i].dims,t.data_type)
        a,o=nh.to_array(t).astype('f4').ravel(),nh.to_array(BI[i]).astype('f4').ravel(); c=float(np.dot(a,o)/np.linalg.norm(a)/np.linalg.norm(o)); assert c>.9,(i,key,c)
        BI[i].raw_data=t.raw_data if t.raw_data else nh.to_array(t).tobytes(); BI[i].ClearField('float_data'); BI[i].ClearField('int32_data'); done.add(i)
left=[(k,list(v.dims)) for k,v in BI.items() if v.data_type in(1,10,2) and int(np.prod(v.dims or [1]))>1 and k not in done]; print('not replaced:',left)
def clean(g):
    dead={i for n in [] for i in n}
    used={i for _,n in nodes(B) for i in n.input}
    keep=[i for i in g.initializer if i.name in used]; del g.initializer[:]; g.initializer.extend(keep)
    for n in g.node:
        for a in n.attribute:
            if a.HasField('g'): clean(a.g)
clean(B.graph); B.graph.initializer.extend(new.values()); print('mm',len(new)//2)
import os; os.makedirs('models/fast/onnx',exist_ok=True); f='models/fast/onnx/decoder_model_merged_q4f16.onnx'; onnx.save(B,f); print(os.path.getsize(f))
import onnxruntime as ort; print('loads',len(ort.InferenceSession(f,providers=['CPUExecutionProvider']).get_inputs()))
