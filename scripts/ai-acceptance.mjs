// Interactive, synthetic C5. This harness neither edits the solution nor invokes a model.
import { randomBytes, randomInt } from 'node:crypto';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

export function challenge(write, source) {
    const suffix = randomBytes(4).toString('hex');
    const file = 'checks/state_' + suffix;
    const method = ['take_damage','hit','apply_injury'][randomInt(3)] + '_' + suffix;
    const timer = ['deadline','recover_at','until_tick'][randomInt(3)];
    const input = ['now','clock_tick','instant'][randomInt(3)];
    const fixture = source.replaceAll('/checks/timer','/'+file)
        .replaceAll('deadline',timer).replaceAll('hit(',method+'(')
        .replaceAll(/\bnow\b/g,input);
    write(file+'.c','\n'.repeat(randomInt(1,12))+fixture);
}

// Input is a line of JSON containing [tool suffix, arguments, expected success?] triples.
// A "$" session or generation refers to the latest attach or stop, respectively.
export async function drive(root,call) {
    const reader = createInterface({ input:process.stdin, terminal:false });
    let session, generation;
    console.log(JSON.stringify({ root,instance:'dev',rule:'Damage at 100 and 103 must recover at 110 exactly once.' }));
    try {
        for await (const line of reader) {
            if (line.trim()==='exit') return;
            try {
                for (const [tool,args={},ok=true] of JSON.parse(line)) {
                    if (args.session==='$') args.session=session;
                    if (args.generation==='$') args.generation=generation;
                    let data=await call(tool,args,ok);
                    if (tool==='attach') session=data.session;
                    if (tool==='test' && data.testRunning) {
                        for(let i=0;i<120 && !data.paused && data.testRunning;i++){
                            await delay(50);
                            data=await call('debug_status',{session});
                        }
                    }
                    if (data.paused) generation=data.generation;
                    if (tool==='disconnect' && data.heartbeatVerified) session=undefined;
                    console.log(JSON.stringify({tool,data}));
                }
            } catch (error) {
                console.error('Request failed:',error.message);
            }
            console.log('ready');
        }
    } finally {
        if (session) await call('disconnect',{session});
        reader.close();
    }
}
