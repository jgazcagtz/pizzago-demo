import { AsyncLocalStorage } from 'node:async_hooks';

const requests = new AsyncLocalStorage();
const expired = () => Object.assign(new Error('request_deadline_exceeded'), { code: 'request_deadline_exceeded', status: 504 });
export function deadlineAt(reserveMs = 0) {
  return (requests.getStore()?.deadlineAt ?? Date.now() + 60000) - reserveMs;
}
export function remainingMs(reserveMs = 0, explicitDeadline = Infinity) {
  return Math.max(0, Math.min(deadlineAt(reserveMs), explicitDeadline) - Date.now());
}
export function requestTimeout(maximumMs = 12000, reserveMs = 0, explicitDeadline = Infinity) {
  const available = Math.min(maximumMs, remainingMs(reserveMs, explicitDeadline));
  if (available < 1) throw expired();
  return available;
}
export function runWithDeadline(end, operation) {
  const existing = requests.getStore()?.deadlineAt ?? Infinity;
  return requests.run({ deadlineAt: Math.min(existing, end) }, operation);
}
export function withDeadline(handler, budgetMs = 55000) {
  return function deadlineHandler(req, res) {
    return runWithDeadline(Date.now() + budgetMs, () => handler(req, res));
  };
}
