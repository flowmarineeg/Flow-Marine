'use strict';

// DB side of the estimate (Layer 1) Excel import. Rules are pure: estimateImport.logic.js.
// Scope = one Round and ONE AGENT chosen on the screen for the whole file (2026-12-07); the sheet's Customer column is matched to the Customer master data (customerId); the voyage of each row is found by the
// server from the row's own POL/POD (voyageMatch). Save never trusts the preview echo: it analyses the raw rows again (FL-02).

const mongoose = require('mongoose');
const ManualBooking = require('./manualBooking.model');
const ContainerType = require('../containerTypes/containerType.model');
const Port          = require('../locations/port.model');
const Agent         = require('../agents/agent.model');
const Customer      = require('../customers/customer.model');
const { nextNumberBatch } = require('../../utils/autoNumber');
const { invalidateRoundCache } = require('../capacity/capacity.service');
const { loadBookableRound, loadRoundVoyages, match, describe } = require('./bookingVoyage.service');
const { assertPartner } = require('./partnerScope');
const { computeTotals, fetchSizeMap } = require('./manualBooking.service');
const L = require('./estimateImport.logic');

const FIELDS = ['sheetRow', 'sr', 'customer', 'status', 'commodity', 'type', 'pol', 'pod', 'qty20', 'qty40', 'tonnage', 'voyageOverrideId'];

/** The parsed rows of a request: a raw sheet matrix is parsed here, parsed rows are re-read field by field. */
const rowsOf = ({ matrix, rows }) => {
  if (Array.isArray(matrix)) return L.parseMatrix(matrix);
  if (!Array.isArray(rows) || !rows.length) throw { status: 400, message: 'No rows provided' };
  return rows.map((r, i) => {
    const o = {};
    FIELDS.forEach((f) => { o[f] = r && r[f] !== undefined && r[f] !== null ? String(r[f]).trim() : ''; });
    if (!o.sheetRow) o.sheetRow = String(i + 1);
    return o;
  });
};

const voyageView = (c) => (c ? {
  _id: c.voyageId, voyageNumber: c.voyageNumber, voyageName: c.voyageName, direction: c.direction, status: c.status,
  polLegKey: c.polLegKey, podLegKey: c.podLegKey,
} : null);

/** Every row analysed from its raw fields. Used by preview AND save. */
const analyse = async ({ matrix, rows, roundId, agentId, scope = null }) => {
  const parsed = rowsOf({ matrix, rows });
  if (!parsed.length) throw { status: 400, message: 'The file has no data rows' };
  if (!roundId) throw { status: 400, message: 'Round is required' };
  if (!agentId || !mongoose.isValidObjectId(String(agentId))) throw { status: 400, message: 'Agent is required' };
  const agent = await Agent.findById(agentId).select('agentName agentCode status').lean();
  if (!agent) throw { status: 404, message: 'Agent not found' };
  if (agent.status && agent.status !== 'Active') throw { status: 400, message: 'The selected agent is not Active' };
  const round = await loadBookableRound(roundId);
  const voyages = await loadRoundVoyages(roundId);
  if (!voyages.length) throw { status: 404, message: 'No voyages found in this Round' };

  const [customers, ports, cts] = await Promise.all([
    Customer.find({}).select('customerName customerCode status').lean(),
    Port.find({}).select('name code').lean(),
    ContainerType.find({}).sort({ code: 1 }).lean(),
  ]);
  const customerIndex = L.buildCustomerIndex(customers);
  const portMap = {};
  ports.forEach((p) => {
    if (p.name) portMap[p.name.trim().toUpperCase()] = p;
    if (p.code) portMap[p.code.trim().toUpperCase()] = p;
  });
  const ctFor = (size, type) => cts.find((c) => c.size === size && c.type === type) || null;

  const out = parsed.map((row) => {
    const errors = L.validateRow(row);
    const warnings = [];
    const status = scope ? 'Pending' : (L.mapStatus(row.status) || 'Pending'); // partner users always create Pending

    const cu = row.customer ? L.resolveCustomer(row.customer, customerIndex) : {};
    if (cu.error) errors.push(cu.error);
    if (cu.warning) warnings.push(cu.warning);

    const pol = L.resolvePort(row.pol, portMap);
    const pod = L.resolvePort(row.pod, portMap);
    if (row.pol && !pol.port) errors.push(`POL "${row.pol}" not found in system`);
    if (row.pod && !pod.port) errors.push(`POD "${row.pod}" not found in system`);
    if (pol.viaAlias) warnings.push(`POL "${row.pol}" read as ${pol.port.code}`);
    if (pod.viaAlias) warnings.push(`POD "${row.pod}" read as ${pod.port.code}`);
    if (pol.port && pod.port && String(pol.port._id) === String(pod.port._id)) errors.push('POL and POD cannot be the same port');

    // Cargo lines + the container type of each (Dry / Open Top by size)
    let cargo = [];
    if (!errors.some((e) => /volume|tonnage/i.test(e))) {
      cargo = L.buildCargoLines(row).map((c) => {
        const ct = ctFor(c.size, c.containerType);
        if (!ct) errors.push(`No ${c.containerType} ${c.size} container type in the system`);
        return { ...c, containerTypeId: ct ? String(ct._id) : null, containerCode: ct ? ct.code : null };
      });
    }
    const t = L.mapType(row.type);
    if (t.warning) warnings.push(t.warning);

    let res = { status: 'unresolved', voyage: null, candidates: [] };
    if (pol.port && pod.port && String(pol.port._id) !== String(pod.port._id)) {
      res = describe(match({ voyages, polId: pol.port._id, podId: pod.port._id, voyageId: row.voyageOverrideId || undefined }));
    }
    let voyageError = null;
    if (!errors.length) {
      if (res.overrideInvalid) voyageError = 'The selected voyage does not run from this POL to this POD';
      else if (res.status === 'unresolved') voyageError = 'No voyage in this Round runs from this POL to this POD';
      else if (res.status === 'ambiguous') voyageError = 'Several voyages in this Round run from this POL to this POD - choose the intended one';
    }

    const rowStatus = errors.length ? 'invalid' : (res.status !== 'resolved' ? res.status : 'valid');
    return {
      ...row,
      _status: status,
      _cargo: cargo,
      _teu: cargo.reduce((a, c) => a + c.teu, 0),
      _remarks: t.note,
      _resolvedAgent: { _id: String(agent._id), agentName: agent.agentName },
      _resolvedCustomer: cu.customer ? { _id: String(cu.customer._id), customerName: cu.customer.customerName } : null,
      _resolvedPol: pol.port ? { _id: String(pol.port._id), name: pol.port.name, code: pol.port.code } : null,
      _resolvedPod: pod.port ? { _id: String(pod.port._id), name: pod.port.name, code: pod.port.code } : null,
      _resolvedVoyage: res.voyage ? voyageView(res.voyage) : null,
      _voyageCandidates: (res.candidates || []).map(voyageView),
      _errors: [...errors, ...(voyageError ? [voyageError] : [])],
      _warnings: warnings,
      _rowStatus: rowStatus,
    };
  });
  return { rows: out, round, agent };
};

// ── Preview ───────────────────────────────────────────────────────────────────
const preview = async (args) => {
  const { rows } = await analyse(args);
  return { rows, summary: L.summarise(rows) };
};

// ── Save ──────────────────────────────────────────────────────────────────────
const save = async ({ matrix, rows, roundId, agentId, createdBy, partnerId = null, scope = null }) => {
  const { rows: analysed } = await analyse({ matrix, rows, roundId, agentId, scope });
  const saveable = analysed.filter((r) => r._rowStatus === 'valid');
  if (!saveable.length) throw { status: 400, message: 'No valid rows to save' };
  const failed = analysed.filter((r) => r._rowStatus !== 'valid')
    .map((r) => ({ sheetRow: r.sheetRow, customer: r.customer, reason: (r._errors || [])[0] || 'Unresolved' }));

  const labelPartner = scope || await assertPartner(partnerId);
  const source = scope ? 'PartnerUser' : 'Staff';
  const numbers = await nextNumberBatch('manualBooking', saveable.length); // outside the transaction: a rollback burns numbers, never duplicates

  const allIds = saveable.flatMap((r) => r._cargo.map((c) => c.containerTypeId));
  const sizeMap = await fetchSizeMap(allIds);
  const warnings = [];
  const docs = saveable.map((r, i) => {
    const t = computeTotals(
      r._cargo.map((c) => ({ containerTypeId: c.containerTypeId, quantity: c.quantity, rate: 0, dg: c.dg, dgValue: c.dgValue, commodity: c.commodity, vgm: c.vgm })),
      sizeMap
    );
    warnings.push(...t.warnings);
    return {
      bookingNumber: numbers[i],
      voyageId: r._resolvedVoyage._id,
      agentId: r._resolvedAgent._id,
      customerId: r._resolvedCustomer ? r._resolvedCustomer._id : null,
      polId: r._resolvedPol._id, podId: r._resolvedPod._id,
      polLegKey: r._resolvedVoyage.polLegKey, podLegKey: r._resolvedVoyage.podLegKey,
      partnerId: labelPartner, source,
      kind: 'Estimate',
      cargoRows: t.computed,
      totalFreight: t.totalFreight, totalTEU: t.totalTEU, totalUnits: t.totalUnits,
      remarks: [r._remarks, !r._resolvedCustomer && r.customer ? `Customer (sheet): ${r.customer}` : null].filter(Boolean).join(' · ') || null,
      status: r._status,
      createdBy, updatedBy: createdBy,
    };
  });

  // One transaction: a failed write rolls the whole file back. Nothing is half-imported.
  const s = await mongoose.startSession();
  let created;
  try {
    await s.withTransaction(async () => { created = await ManualBooking.insertMany(docs, { session: s }); });
  } finally { s.endSession(); }

  invalidateRoundCache(roundId);
  return {
    created: created.map((b) => b.bookingNumber),
    createdCount: created.length,
    totalTEU: created.reduce((a, b) => a + b.totalTEU, 0),
    failed,
    warnings,
  };
};

// ── Template (download) ──────────────────────────────────────────────────────
/** The blank template with the system's lists: agents, container types and, with a round, that round's ports. */
const template = async ({ roundId = null } = {}) => {
  const { getLookups } = require('./bookingLookups.service');
  const { buildEstimateTemplate } = require('./estimateTemplate');
  const lk = await getLookups({ roundId: roundId || undefined, partnerScope: true }); // no partner list needed
  const customers = await Customer.find({ status: 'Active' }).select('customerName customerCode').sort({ customerName: 1 }).lean();
  let title = '';
  if (roundId) {
    const Round = require('../rounds/round.model');
    const r = await Round.findById(roundId).select('roundNumber roundName').lean();
    if (!r) throw { status: 404, message: 'Round not found' };
    title = [r.roundNumber, r.roundName].filter(Boolean).join(' - ');
  }
  const buffer = await buildEstimateTemplate({ customers, agents: lk.agents, ports: lk.ports, containerTypes: lk.containerTypes, title });
  return { buffer, title };
};

module.exports = { analyse, preview, save, template };
