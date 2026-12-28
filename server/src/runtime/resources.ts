import type { PlanId } from '../db/store.js';

export interface RuntimeResources { cpu:number; memoryGb:number; }

const resources:Record<PlanId,RuntimeResources>={
  free:{cpu:1,memoryGb:1},
  pro:{cpu:2,memoryGb:4},
  studio:{cpu:4,memoryGb:8}
};

export function runtimeResourcesForPlan(plan:PlanId):RuntimeResources {
  return {...resources[plan]};
}
