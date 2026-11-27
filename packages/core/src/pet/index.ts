/** v5.7 桌宠外部端点子域：凭证存取 + 控制通道客户端。 */
export {
  applyPetEndpointPatch,
  createPetEndpointToken,
  readPetEndpoints,
  resolvePetEndpointsPath,
  writePetEndpoints,
  type PetEndpointPatch,
  type PetEndpointTarget,
} from './endpoints-store';
export {
  createPetChannelClient,
  type PetChannelClient,
  type PetChannelClientOptions,
} from './channel-client';
