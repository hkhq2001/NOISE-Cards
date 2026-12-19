const express=require('express');
const http=require('http');
const {Server}=require('socket.io');
const crypto=require('crypto');
const app=express(), server=http.createServer(app), io=new Server(server);
app.use(express.static('public'));
app.get('/healthz',(req,res)=>res.json({ok:true,game:'NOISE | خلف الأبواب'}));
const PORT=process.env.PORT||3000, ADMIN_CODE=process.env.ADMIN_CODE||'';
const state={players:{},doors:[],settings:{doorCount:13,capacity:3,timeLimit:90},phase:'lobby',endsAt:null};
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const safe=p=>({id:p.id,name:p.name,connected:p.connected,door:p.door,status:p.status});
function snapshot(){return {settings:state.settings,phase:state.phase,endsAt:state.endsAt,doors:state.doors.map(d=>({id:d.id,closed:d.closed,players:d.players.map(id=>state.players[id]).filter(Boolean).map(safe)})),players:Object.values(state.players).map(safe)}}
function emit(){io.emit('state',snapshot())}
function setupDoors(){state.doors=Array.from({length:state.settings.doorCount},(_,i)=>({id:i+1,closed:false,players:[]}))}
function removeFromDoor(p){if(p.door){const d=state.doors.find(x=>x.id===p.door);if(d)d.players=d.players.filter(id=>id!==p.id)}p.door=null}
function finish(){if(state.phase!=='playing')return;state.phase='results';state.endsAt=null;for(const p of Object.values(state.players)){if(p.status!=='safe')p.status='eliminated'}emit();io.emit('round-finished')}
io.on('connection',socket=>{
 socket.on('player:join',({name}={})=>{name=String(name||'').trim().slice(0,28);if(!name)return socket.emit('error:msg','اكتب اسمك');const existing=Object.values(state.players).find(p=>p.name.toLowerCase()===name.toLowerCase());if(!existing)return socket.emit('error:msg','اسمك غير مسجل لدى المشرف');if(existing.connected&&existing.socketId!==socket.id)return socket.emit('error:msg','الاسم مستخدم حالياً');existing.connected=true;existing.socketId=socket.id;if(state.phase==='results'&&existing.status!=='safe')existing.status='eliminated';else if(state.phase==='playing'&&existing.status!=='safe'&&existing.status!=='eliminated')existing.status='active';socket.data.playerId=existing.id;socket.emit('joined',{player:safe(existing)});emit()});
 socket.on('admin:login',({code}={})=>{if(!ADMIN_CODE||hash(code)!==hash(ADMIN_CODE))return socket.emit('admin:auth',false);socket.data.admin=true;socket.emit('admin:auth',true);socket.emit('state',snapshot())});
 socket.on('admin:add-player',({name}={})=>{if(!socket.data.admin)return;name=String(name||'').trim().slice(0,28);if(!name||Object.values(state.players).some(p=>p.name.toLowerCase()===name.toLowerCase()))return;const id=crypto.randomUUID();state.players[id]={id,name,connected:false,socketId:null,door:null,status:'waiting'};emit()});
 socket.on('admin:remove-player',({id}={})=>{if(!socket.data.admin)return;const p=state.players[id];if(!p)return;removeFromDoor(p);if(p.socketId)io.to(p.socketId).emit('removed');delete state.players[id];emit()});
 socket.on('admin:settings',({doorCount,capacity,timeLimit}={})=>{if(!socket.data.admin||state.phase==='playing')return;state.settings.doorCount=Math.max(1,Math.min(30,Number(doorCount)||13));state.settings.capacity=Math.max(1,Math.min(20,Number(capacity)||3));state.settings.timeLimit=Math.max(10,Math.min(3600,Number(timeLimit)||90));setupDoors();emit()});
 socket.on('admin:start',()=>{if(!socket.data.admin)return;setupDoors();state.phase='playing';state.endsAt=Date.now()+state.settings.timeLimit*1000;for(const p of Object.values(state.players)){p.door=null;p.status=p.connected?'active':'waiting'}emit();clearTimeout(global.roundTimer);global.roundTimer=setTimeout(finish,state.settings.timeLimit*1000)});
 socket.on('admin:reset',()=>{if(!socket.data.admin)return;clearTimeout(global.roundTimer);state.phase='lobby';state.endsAt=null;for(const p of Object.values(state.players)){removeFromDoor(p);p.status='waiting'}setupDoors();emit()});
 socket.on('admin:restart-game',()=>{if(!socket.data.admin)return;clearTimeout(global.roundTimer);for(const p of Object.values(state.players)){if(p.socketId){io.to(p.socketId).emit('removed');const client=io.sockets.sockets.get(p.socketId);if(client)client.disconnect(true)}}state.players={};state.settings={doorCount:13,capacity:3,timeLimit:90};state.phase='lobby';state.endsAt=null;setupDoors();emit()});
 socket.on('door:leave',()=>{const p=state.players[socket.data.playerId];if(!p||state.phase!=='playing'||p.status!=='active'||!p.door)return;const d=state.doors.find(x=>x.id===p.door);if(!d||d.closed)return;removeFromDoor(p);emit()});
 // Validate the destination before releasing the player's current unfilled door.
 socket.on('door:choose',({doorId}={})=>{const p=state.players[socket.data.playerId];if(!p||state.phase!=='playing'||p.status!=='active')return;const d=state.doors.find(x=>x.id===Number(doorId));if(!d||d.closed||d.players.length>=state.settings.capacity)return;if(p.door){const current=state.doors.find(x=>x.id===p.door);if(!current||current.closed)return;removeFromDoor(p)}d.players.push(p.id);p.door=d.id;if(d.players.length===state.settings.capacity){d.closed=true;d.players.forEach(id=>{state.players[id].status='safe'})}emit();if(Object.values(state.players).filter(x=>x.connected&&x.status==='active').length===0)finish()});
 socket.on('disconnect',()=>{const p=state.players[socket.data.playerId];if(p&&p.socketId===socket.id){p.connected=false;p.socketId=null;emit()}});
});
setupDoors();server.listen(PORT,'0.0.0.0',()=>console.log('NOISE Behind the Doors listening on '+PORT));
