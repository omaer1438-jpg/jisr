import onnx,sys,collections
def load(f): return onnx.load(f)
def inits(m):
    d={i.name:i for i in m.graph.initializer}
    for n in m.graph.node:
        for a in n.attribute:
            if a.HasField('g'): d.update({i.name:i for i in a.g.initializer})
    return d
def nodes(m):
    out=[]
    def w(g,b):
        for n in g.node:
            out.append((b,n))
            for a in n.attribute:
                if a.HasField('g'): w(a.g,a.name)
    w(m.graph,'top'); return out
if __name__=='__main__':
    for f in sys.argv[1:]:
        m=load(f); I=inits(m); print('==',f,len(I)); seen=collections.OrderedDict()
        for b,n in nodes(m):
            for k,i in enumerate(n.input):
                if i in I: seen.setdefault(i,[]).append((b,n.op_type,n.name,k))
        for i,u in list(seen.items()):
            if any('layers.0' in x[2] or 'layers' not in x[2] for x in u): print(i,list(I[i].dims),I[i].data_type,[(x[0][:4],x[1],x[2].replace('/model/decoder',''),x[3]) for x in u][:4], len(u))
