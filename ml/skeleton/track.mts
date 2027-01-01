// track.mts video start seconds out.json spec.json weights.bin [x y tapped]  : the app's own follower, near player; 0..1 places not used: video pixels at 1280 wide at most
import fs from 'node:fs'; import {spawn,execFileSync} from 'node:child_process'; import {createRequire} from 'node:module';
const d=(m:any)=>m.default??m, R='/home/user/coach-lab/', req=createRequire(R+'package.json');
const tf=req('@tensorflow/tfjs-core'); const wasm=req('@tensorflow/tfjs-backend-wasm'); wasm.setWasmPaths(R+'node_modules/@tensorflow/tfjs-backend-wasm/dist/'); await tf.setBackend('wasm'); await tf.ready();
const N:any=d(await import(R+'lib/ownSkeleton/net.ts')),F:any=d(await import(R+'lib/ownSkeleton/follow.ts')),P:any=d(await import(R+'lib/ownSkeleton/picture.ts'));
const [video,start,secs,out,spec,bin,tx,ty]=process.argv.slice(2);
const q=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,avg_frame_rate:stream_side_data=rotation','-of','json',video],{encoding:'utf8'}),s=JSON.parse(q).streams[0],[a,b]=s.avg_frame_rate.split('/').map(Number),fps=a/b;
const rot=Math.abs(s.side_data_list?.[0]?.rotation??0)===90,W0=rot?s.height:s.width,H0=rot?s.width:s.height,sc=Math.min(1,1280/Math.max(W0,H0)),w=2*Math.round(W0*sc/2),h=2*Math.round(H0*sc/2);
const buf=fs.readFileSync(bin),net=new N.SkeletonNet(tf,JSON.parse(fs.readFileSync(spec,'utf8')),buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength));
if(process.env.PARITY){const x=tf.randomUniform([1,256,192,9],0,1,'float32',3);fs.writeFileSync('par_x.bin',Buffer.from((await x.data()).slice().buffer));fs.writeFileSync('par_y.bin',Buffer.from((await net.run(x).data()).slice().buffer));}
const fo=new F.PlayerFollower(new F.PlayerFinder(tf,net),{fps,tapped:tx?{x:+tx,y:+ty}:null}),lag=Math.max(1,Math.round(fps/30));
const p=spawn('ffmpeg',['-nostdin','-v','error','-threads','1','-ss',start,'-t',secs,'-i',video,'-vf',`scale=${w}:${h}`,'-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-']);
const size=w*h*3,pics:any[]=[];let i=0,n=0,rest:Buffer[]=[],have=0;const at=(k:number)=>pics[Math.min(n-1,Math.max(0,k))],t0=Date.now();
const go=async(k:number)=>{await fo.step([at(k-lag),at(k),at(k+lag)]);if(k-lag-1>=0)pics[k-lag-1]=null;};
for await(const c of p.stdout as any){rest.push(c);have+=c.length;while(have>=size){const all=Buffer.concat(rest);pics.push(new P.BytesPicture(all.subarray(0,size),w,h,3));n++;rest=[all.subarray(size)];have-=size;if(n>lag)await go(i++);}}
while(i<n)await go(i++);
const j=fo.join(),r=fo.raw();
fs.writeFileSync(out,JSON.stringify({video,start:+start,fps,w,h,n,lag,losses:fo.losses,searches:fo.searches.length,win:r.h.map((v:number)=>+v.toFixed(1)),xy:Array.from(j.xy,(v:any)=>Number.isNaN(v)?null:+v.toFixed(2)),sure:Array.from(j.sure,(v:any)=>+v.toFixed(3)),raw:r.xy.map((z:any)=>Array.from({length:17},(_,k)=>[+z[k*12].toFixed(1),+z[k*12+1].toFixed(1)])),rw:r.w.map((z:any)=>Array.from({length:17},(_,k)=>+z[k*6].toFixed(3)))}));
console.log(video.split('/').pop(),start,n,'pictures',w+'x'+h,fps.toFixed(1),'fps | followed',r.h.filter((v:number)=>v>0).length,'losses',fo.losses.length,'searches',fo.searches.length,((Date.now()-t0)/n).toFixed(0),'ms/picture'); process.exit(0);
