"""يبني النموذج السريع لجسر (voice/fast) من نموذج اللهجات المركّب (voice/dialect/onnx).
يسمع ٢٠ ثانية ثابتة على DirectML، والطيف ينحسب على كرت الشاشة. الاستخدام: python fast.py <مجلد dialect/onnx> <generation_config.json> <مجلد الخرج>"""
import onnx,os,sys,json,numpy as np
from onnx import helper as h, numpy_helper as nh, TensorProto as T
import cenc,build
S,L,W=20,192,64   # ثواني السماع، أكثر رموز، وكم موضع نحسب كلماته في الخطوة
def decoder(src,out):
    build.dec('_t.onnx',S,L,src=src)
    m=onnx.load('_t.onnx'); os.remove('_t.onnx'); g=m.graph; by={n.name:n for n in g.node if n.name}; I={t.name:t for t in g.initializer}; N=[]; init=[]; used=set(); cnt=[0]
    def op(t,*x,domain='',**a): cnt[0]+=1; o=f'v{cnt[0]}'; N.append(h.make_node(t,list(x),[o],name=f'n{cnt[0]}',domain=domain,**a)); used.update(x); return o
    def c(v,k,t): init.append(nh.from_array(np.array(v,dtype=t),k)); return k
    w=lambda name: [x for x in by[name].input if x in I][0]
    def lin(x,name,b=True):
        k=name+'_w'; init.append(nh.from_array(cenc.dq(I,by[name+'/MatMul_Q4']),k)); o=op('MatMul',x,k); return op('Add',o,w(name+'/Add')) if b else o
    ln=lambda x,name: op('LayerNormalization',x,w(name+'/Mul'),w(name+'/Add_1'),axis=-1,epsilon=1e-5)
    mha=lambda q,k,v,mask='': op('MultiHeadAttention',q,k,v,'','',mask,domain='com.microsoft',num_heads=20)
    emb=w('/model/decoder/embed_tokens/Gather'); c(nh.to_array(I[w('/model/decoder/embed_positions/Slice')])[:L][None],'pos','f2'); c(np.triu(np.full((L,L),-65504.,'f4'),1)[None,None].repeat(20,1),'causal','f2'); c([-1,1280],'flat','i8'); c([0],'zero','i8')
    x=op('Add',op('Gather',emb,'input_ids'),'pos')
    for i in range(4):
        D=f'/model/decoder/layers.{i}/'; Z,C=D+'self_attn/',D+'encoder_attn/'; y=ln(x,D+'self_attn_layer_norm')
        x=op('Add',x,lin(mha(lin(y,Z+'q_proj'),lin(y,Z+'k_proj',False),lin(y,Z+'v_proj'),'causal'),Z+'out_proj'))
        x=op('Add',x,lin(mha(lin(ln(x,D+'encoder_attn_layer_norm'),C+'q_proj'),lin('hidden',C+'k_proj',False),lin('hidden',C+'v_proj')),C+'out_proj'))
        x=op('Add',x,lin(op('Gelu',lin(ln(x,D+'final_layer_norm'),D+'fc1'),domain='com.microsoft'),D+'fc2'))
    x=op('Reshape',ln(op('Gather',x,'at',axis=1),'/model/decoder/layer_norm'),'flat')
    N.append(h.make_node('ArgMax',[op('Gemm',x,emb,'bias',transB=1)],['tokens'],axis=-1,keepdims=0))
    v=h.make_tensor_value_info
    G=h.make_graph(N,'decoder',[v('input_ids',T.INT64,[1,L]),v('hidden',T.FLOAT16,[1,S*50,1280]),v('at',T.INT64,[W]),v('bias',T.FLOAT16,[51866])],[v('tokens',T.INT64,[W])],[t for t in init if t.name in used]+[I[k] for k in I if k in used])
    onnx.save(h.make_model(G,opset_imports=[h.make_opsetid('',17),h.make_opsetid('com.microsoft',1)],ir_version=10),out)
if __name__=='__main__':
    src,gen,out=sys.argv[1:]; os.makedirs(out,exist_ok=True)
    cenc.encoder(f'{src}/encoder_model_q4f16.onnx',f'{out}/encoder.onnx',S); decoder(f'{src}/decoder_model_merged_q4f16.onnx',f'{out}/decoder.onnx')
    b=np.zeros(51866,'f2'); b[json.load(open(gen))['suppress_tokens']]=-1e4; b[50258:]=-1e4; b.tofile(f'{out}/bias.bin')   # رموز ما هي كلام
    for f in sorted(os.listdir(out)): print(f,os.path.getsize(f'{out}/{f}'))
