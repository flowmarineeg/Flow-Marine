import api from '../config/axios';

// Master data: vessel bunker categories and their items (2026-12-03). Backend /api/v1/bunkers, perm module `bunkers`.
export const BUNKER_UNITS = ['MT', 'L', 'm3'];

export const bunkersService = {
  listCategories: (params)   => api.get('/bunkers/categories', { params }), // { search, status, withItems: 1 }
  createCategory: (data)     => api.post('/bunkers/categories', data),
  updateCategory: (id, data) => api.put(`/bunkers/categories/${id}`, data),
  removeCategory: (id)       => api.delete(`/bunkers/categories/${id}`),
  listTypes:      (params)   => api.get('/bunkers/types', { params }),     // { categoryId, search, status, page, limit }
  createType:     (data)     => api.post('/bunkers/types', data),
  updateType:     (id, data) => api.put(`/bunkers/types/${id}`, data),
  removeType:     (id)       => api.delete(`/bunkers/types/${id}`),
};
