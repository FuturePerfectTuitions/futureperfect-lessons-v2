import existing from './index-step11-year6-catalogue-boundary.js';
import { sparkAdmin } from './spark-admin-route.js';
// All existing requests retain their current implementation. Only explicit
// authenticated admin SPARK API routes are intercepted.
export default {
 async fetch(request,env,ctx){
  const result=await sparkAdmin(request,env,ctx,existing);
  return result||existing.fetch(request,env,ctx);
 }
};
