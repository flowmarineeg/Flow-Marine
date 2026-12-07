import api from '../config/axios';

// New tracking (docs/tracking/tracking.md, 2026-12-07): port calls of a vessel's voyages.
const BASE = '/tracking';

export const trackingService = {
  vessel:         (vesselId, params)               => api.get(`${BASE}/vessel/${vesselId}`, { params }),
  saveCall:       (voyageId, callIndex, data)      => api.put(`${BASE}/voyage/${voyageId}/calls/${callIndex}`, data),
  addOffHire:     (voyageId, callIndex, data)      => api.post(`${BASE}/voyage/${voyageId}/calls/${callIndex}/off-hire`, data),
  removeOffHire:  (voyageId, callIndex, spanId)    => api.delete(`${BASE}/voyage/${voyageId}/calls/${callIndex}/off-hire/${spanId}`),
  addDelay:       (voyageId, callIndex, data)      => api.post(`${BASE}/voyage/${voyageId}/calls/${callIndex}/delays`, data),
  removeDelay:    (voyageId, callIndex, spanId)    => api.delete(`${BASE}/voyage/${voyageId}/calls/${callIndex}/delays/${spanId}`),
  setBunkerPrice: (vesselId, priceUsdPerMt)        => api.put(`${BASE}/vessel/${vesselId}/bunker-price`, { priceUsdPerMt }),
};
