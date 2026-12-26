import {pipeline} from '@huggingface/transformers'
const embed=await pipeline('feature-extraction',process.env.EMBED_PATH||'./data/mini',{
 dtype:'q8',local_files_only:true,session_options:{intraOpNumThreads:2}
})
async function vector(q){return (await embed(q,{pooling:'mean',normalize:true})).data}
const reference='What is the refund policy?'
const base=await vector(reference)
console.log('Cosine similarity to',reference)
for(const q of ['Explain the refund policy.','What is not the refund policy?','What is the return policy?']){
 const candidate=await vector(q)
 const score=base.reduce((sum,x,i)=>sum+x*candidate[i],0)
 console.log(score.toFixed(4),q)
}
