"""جزء السماع بنفس الأوزان وبعمليات مدموجة. full: أسماء الأوزان الكبيرة اللي تنكتب fp16 بدل 8 بت (أسرع وأكبر)."""
import onnx,os,sys,numpy as np
from onnx import helper as h, numpy_helper as nh, TensorProto as T
import build
def dq(I,n):
    a={x.name:x.i for x in n.attribute}; K,N,bs=a['K'],a['N'],a['block_size']; assert a['bits']==8
    q=nh.to_array(I[n.input[1]]).reshape(N,-1,bs).astype('f4'); s=nh.to_array(I[n.input[2]]).astype('f4').reshape(N,-1,1); z=nh.to_array(I[n.input[3]]).astype('f4').reshape(N,-1,1) if len(n.input)>3 and n.input[3] else 128
    return np.ascontiguousarray(((q-z)*s).reshape(N,-1)[:,:K].T.astype('f2'))
def encoder(src,out,S,full=()):
    m=onnx.load(src); g=m.graph; by={n.name:n for n in g.node}; I={t.name:t for t in g.initializer}; a,F,init=build.front(S); N=list(F); used=set(); cnt=[0]
    for n in F: used.update(n.input)
    P=[n for n in g.node if n.op_type=='MatMulNBits']; suffix=P[0].name.split('k_proj/')[-1] if 'k_proj' in P[0].name else P[0].name.split('q_proj/')[-1]
    def op(t,*x,domain='',**a): cnt[0]+=1; o=f'v{cnt[0]}'; N.append(h.make_node(t,list(x),[o],name=f'n{cnt[0]}',domain=domain,**a)); used.update(x); return o
    w=lambda name: [x for x in by[name].input if x in I][0]
    def lin(x,name,b=True):
        n=by[name+'/'+suffix]
        if any(k in name for k in full): k=name+'_w'; init.append(nh.from_array(dq(I,n),k)); o=op('MatMul',x,k)
        else: o=op('MatMulNBits',x,*n.input[1:],domain='com.microsoft',**{k.name:h.get_attribute_value(k) for k in n.attribute})
        return op('Add',o,w(name+'/Add')) if b else o
    def ln(x,name): n=by[name]; return op('LayerNormalization',x,*n.input[1:],axis=-1,epsilon=1e-5)
    lns=[n.name for n in g.node if n.op_type=='LayerNormalization']; conv=[n for n in g.node if n.op_type=='Conv']; gelu=lambda x: op('Gelu',x,domain='com.microsoft')
    x=op('Cast','input_features',to=T.FLOAT16)
    for n in conv: x=gelu(op('Conv',x,*n.input[1:],**{k.name:h.get_attribute_value(k) for k in n.attribute}))
    x=op('Transpose',x,perm=[0,2,1]); e=nh.to_array(I['onnx::Add_3331']); e=e.reshape(-1,1280)[:S*50][None]; init.append(nh.from_array(e.astype('f2'),'pos')); x=op('Add',x,'pos')
    for i in range(32):
        D=f'/layers.{i}/'; y=ln(x,[k for k in lns if k.startswith(D+'self_attn_layer_norm')][0]); Z=D+'self_attn/'
        x=op('Add',x,lin(op('MultiHeadAttention',lin(y,Z+'q_proj'),lin(y,Z+'k_proj',False),lin(y,Z+'v_proj'),domain='com.microsoft',num_heads=20),Z+'out_proj'))
        x=op('Add',x,lin(gelu(lin(ln(x,[k for k in lns if k.startswith(D+'final_layer_norm')][0]),D+'fc1')),D+'fc2'))
    x=ln(x,[k for k in lns if not k.startswith('/layers.')][0]); N.append(h.make_node('Identity',[x],['hidden']))
    G=h.make_graph(N,'encoder',[a],[h.make_tensor_value_info('hidden',T.FLOAT16,[1,S*50,1280])],[t for t in init if t.name in used]+[I[k] for k in I if k in used])
    M=h.make_model(G,opset_imports=[h.make_opsetid('',17),h.make_opsetid('com.microsoft',1)],ir_version=10)
    for n in N:
        if n.op_type=='Split': del n.attribute[:]; n.attribute.extend([h.make_attribute('axis',1)])
    onnx.save(M,out); print(out,os.path.getsize(out),len(N),suffix)
if __name__=='__main__':
    encoder('models/dyn/onnx/encoder_model_q4f16.onnx','eng/ce8.onnx',20); encoder('models/dyn/onnx/encoder_model_q4f16.onnx','eng/ceA.onnx',20,('self_attn',)); encoder('models/dyn/onnx/encoder_model_q4f16.onnx','eng/ce16.onnx',20,('layers',))
