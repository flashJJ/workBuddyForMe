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
/** v6.3 M3b：她的小节目（编排缓存） */
export {
  PET_PROGRAMS_META_KEY, PetProgramLimitError, createPetProgramService,
  type PetProgramService, type PetProgramStore,
} from './program-service';
