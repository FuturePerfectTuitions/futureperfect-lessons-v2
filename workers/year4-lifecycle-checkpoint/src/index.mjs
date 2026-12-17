import {update} from './checkpoint.mjs';
// Intentionally fail closed: no production authentication/history adapter or initialization.
export const workerName='fpt-year4-lifecycle-checkpoint';
export class Year4MonotonicCheckpoint {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(){return new Response('Checkpoint unavailable: production evidence adapter disabled',{status:503});}
}
export default {async fetch(){return new Response('Synthetic-only build; deployment disabled',{status:503});}};
