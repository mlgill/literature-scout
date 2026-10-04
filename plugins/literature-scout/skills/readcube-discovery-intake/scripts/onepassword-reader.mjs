// Keychain-backed, vault-scoped reads. No fallback account, prompts, or secret output.
import path from 'node:path';

const forwarded = ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'USER', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'TZ', '__CF_USER_TEXT_ENCODING'];
const check = (ok, message) => { if (!ok) throw new Error(message); };
function childEnvironment(environment) {
  return Object.fromEntries(forwarded.filter(name => Object.hasOwn(environment, name)).map(name => [name, environment[name]]));
}
function output(result) {
  check(result && !result.error && result.status === 0, 'credential_read_unavailable');
  const value = Buffer.isBuffer(result.stdout) ? result.stdout.toString('utf8') : result.stdout;
  check(typeof value === 'string' && value.trim(), 'credential_read_unavailable');
  return value.trim();
}
export function readOnePasswordCredential(reference, run, environment, config) {
  check(typeof reference === 'string' && /^op:\/\/[a-z0-9]{26}\/[a-z0-9]{26}\/[a-zA-Z0-9_-]+$/.test(reference), 'explicit_credential_reference_required');
  check(typeof run === 'function' && typeof environment?.USER === 'string' && environment.USER, 'explicit_credential_runner_required');
  check(config && ['op_binary', 'security_binary'].every(key => typeof config[key] === 'string' && path.isAbsolute(config[key])) && typeof config.keychain_service === 'string' && config.keychain_service, 'explicit_credential_reader_required');
  const raw = output(run(config.security_binary, ['find-generic-password', '-a', environment.USER, '-s', config.keychain_service, '-w'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: childEnvironment(environment),
  }));
  const token = raw.startsWith('ops_') ? raw : raw.length % 2 === 0 && /^[a-f0-9]+$/i.test(raw) ? Buffer.from(raw, 'hex').toString('utf8') : null;
  check(typeof token === 'string' && token.startsWith('ops_'), 'service_account_token_unavailable');
  return output(run(config.op_binary, ['read', reference], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...childEnvironment(environment), OP_SERVICE_ACCOUNT_TOKEN: token },
  }));
}
