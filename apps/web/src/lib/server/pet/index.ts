/** v5.7 桌宠外部端点 Web 侧子域：鉴权/限流 + OBS 访问判定。 */
export {
  assertLoopbackHost,
  authenticatePetEndpoint,
  checkPetRateLimit,
  resolvePetOrigin,
} from './endpoint-auth';
export type { PetEndpointAuthResult } from './endpoint-auth';
export { resolvePetObsAccess } from './obs-access';
export type { PetObsAccess } from './obs-access';
