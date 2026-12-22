import onnx,os,sys,numpy as np,json
from onnx import helper as h, numpy_helper as nh, TensorProto as T
SR=16000
def mel_filters():
    f2m=lambda f: np.where(f<1000, f*3/200, 15+np.log(np.maximum(f,1e-9)/1000)*27/np.log(6.4))
    m2f=lambda m: np.where(m<15, m*200/3, 1000*np.exp(np.log(6.4)/27*(m-15)))
    fr=np.linspace(0,SR/2,201); p=m2f(np.linspace(f2m(np.array(0.)),f2m(np.array(8000.)),130)); d=np.diff(p)
    s=p[:,None]-fr[None]; F=np.maximum(0,np.minimum(-s[:-2]/d[:-1,None], s[2:]/d[1:,None])); return (F*(2/(p[2:]-p[:-2]))[:,None]).astype('f4')
def front(sec):
    """صوت -> طيف ميل مثل WhisperFeatureExtractor بالضبط. الدخل: الصوت مع ٢٠٠ عيّنة انعكاس من كل جهة."""
    n=np.arange(400); w=0.5-0.5*np.cos(2*np.pi*n/400); k=np.arange(201)[:,None]
    B=np.concatenate([np.cos(2*np.pi*k*n/400)*w, -np.sin(2*np.pi*k*n/400)*w]).astype('f4')[:,None,:]
    c=lambda v,k,t='f4': nh.from_array(np.array(v,dtype=t),k)
    init=[nh.from_array(B,'m_dft'),nh.from_array(mel_filters()[None],'m_mel'),c(1e-10,'m_eps'),c(1/np.log(10),'m_l10'),c(8,'m_8'),c(4,'m_4'),c(.25,'m_q'),c([201,201],'m_sp','i8')]
    N=[h.make_node('Conv',['audio','m_dft'],['m_s'],strides=[160],kernel_shape=[400]),
       h.make_node('Split',['m_s','m_sp'],['m_re','m_im'],axis=1),h.make_node('Mul',['m_re','m_re'],['m_r2']),h.make_node('Mul',['m_im','m_im'],['m_i2']),h.make_node('Add',['m_r2','m_i2'],['m_pw']),
       h.make_node('MatMul',['m_mel','m_pw'],['m_m']),h.make_node('Max',['m_m','m_eps'],['m_c']),h.make_node('Log',['m_c'],['m_ln']),h.make_node('Mul',['m_ln','m_l10'],['m_lg']),
       h.make_node('ReduceMax',['m_lg'],['m_mx'],axes=[1,2],keepdims=1),h.make_node('Sub',['m_mx','m_8'],['m_fl']),h.make_node('Max',['m_lg','m_fl'],['m_cl']),h.make_node('Add',['m_cl','m_4'],['m_a4']),h.make_node('Mul',['m_a4','m_q'],['input_features'])]
    return h.make_tensor_value_info('audio',T.FLOAT,[1,1,sec*SR+400-160]),N,init
def enc(src,out,sec):
    m=onnx.load(src); g=m.graph; a,N,I=front(sec); assert g.input[0].name=='input_features'
    del g.input[:]; g.input.append(a); old=list(g.node); del g.node[:]; g.node.extend(N+old); g.initializer.extend(I); del g.value_info[:]
    # الخرج fp16 مباشرة
    o=g.output[0]; last=[n for n in g.node if o.name in n.output][0]; assert last.op_type=='Cast'; x=last.input[0]; g.node.remove(last)
    for n in g.node:
        for k,y in enumerate(n.output):
            if y==x: n.output[k]='hidden'
        for k,y in enumerate(n.input):
            if y==x: n.input[k]='hidden'
    del g.output[:]; g.output.append(h.make_tensor_value_info('hidden',T.FLOAT16,[1,sec*50,1280]))
    onnx.save(m,out); print(out,os.path.getsize(out))
def dec(out,sec,L,bs=1,K=6,src='models/dyn/onnx/decoder_model_merged_q4f16.onnx'):
    m=onnx.load(src); g=m.graph
    If=[n for n in g.node if n.op_type=='If'][0]; b=[a.g for a in If.attribute if a.name=='else_branch'][0]
    used={x for n in b.node for x in n.input}; gi={i.name for i in g.input}; pre=[n for n in g.node if n.op_type=='Cast' and n.input[0] in gi and n.output[0] in used]
    ren={n.output[0]:n.input[0] for n in pre}
    logits=b.output[0].name; nodes=list(b.node)
    for n in nodes:
        for k,x in enumerate(n.input):
            if x in ren: n.input[k]=ren[x]
    gen=json.load(open('models/dyn/generation_config.json')); bias=np.zeros(51866,'f4'); bias[gen['suppress_tokens']]=-1e4; bias[50258:]=-1e4
    c=lambda v,k,t: nh.from_array(np.array(v,dtype=t),k)
    init=list(g.initializer)+list(b.initializer)+[nh.from_array(bias,'t_bias'),c([K],'t_k','i8')]
    nodes+=[h.make_node('Cast',[logits],['t_f'],to=1),h.make_node('LogSoftmax',['t_f'],['t_l'],axis=-1),h.make_node('Add',['t_l','t_bias'],['t_b']),h.make_node('TopK',['t_b','t_k'],['scores','tokens'],axis=-1)]
    need={x for n in nodes for x in n.input}; init=[t for t in init if t.name in need]
    # نشيل اللي ما يوصل للخرج (مخزن الكاش)
    want={'scores','tokens'}; keep=[]
    for n in reversed(nodes):
        if any(o in want for o in n.output): keep.append(n); want|=set(n.input)
    G=h.make_graph(keep[::-1],'dec',[h.make_tensor_value_info('input_ids',T.INT64,[bs,L]),h.make_tensor_value_info('encoder_hidden_states',T.FLOAT16,[1,sec*50,1280])],[h.make_tensor_value_info('scores',T.FLOAT,[bs,L,K]),h.make_tensor_value_info('tokens',T.INT64,[bs,L,K])],[t for t in init if t.name in want])
    M=h.make_model(G,opset_imports=m.opset_import,ir_version=m.ir_version); onnx.save(M,out); print(out,os.path.getsize(out),len(keep))
if __name__=='__main__':
    os.makedirs('eng',exist_ok=True)
    for s in (12,30):
        enc('models/dyn/onnx/encoder_model_q4f16.onnx',f'eng/e{s}q.onnx',s); enc('models/f16/onnx/encoder_model_fp16.onnx',f'eng/e{s}f.onnx',s)
        for L in (64,128): dec(f'eng/d{s}_{L}.onnx',s,L)
