// Install/redeploy only the LAN proxy. PocketBase itself is never restarted.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createLanProxy} from './lan-proxy.mjs';

const [configPath, backupPath] = process.argv.slice(2);
if (process.argv.length !== 4 || !path.isAbsolute(configPath) || !path.isAbsolute(backupPath))
  throw new Error('usage_install-lan-proxy_ABSOLUTE_CONFIG_NEW_BACKUP_DIRECTORY');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
createLanProxy(config.listen_url, config.upstream_url).server.close();
if (config.uid !== process.getuid() || !/^[a-zA-Z][a-zA-Z0-9.-]+$/.test(config.label))
  throw new Error('explicit_local_proxy_identity_required');
for (const key of ['node_binary', 'directory', 'plist'])
  if (typeof config[key] !== 'string' || !path.isAbsolute(config[key])) throw new Error('absolute_paths_required');
fs.accessSync(config.node_binary, fs.constants.X_OK);
const source = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lan-proxy.mjs');
const deployed = path.join(config.directory, 'lan-proxy.mjs');
fs.mkdirSync(backupPath, {mode: 0o700});
for (const file of [config.plist, deployed, path.join(config.directory, 'config.json')]) {
  if (fs.existsSync(file)) {
    if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error('regular_deployment_files_required');
    fs.copyFileSync(file, path.join(backupPath, path.basename(file)), fs.constants.COPYFILE_EXCL);
  }
}
if (!fs.existsSync(config.directory)) fs.mkdirSync(config.directory, {mode: 0o700});
const stat = fs.lstatSync(config.directory);
if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077))
  throw new Error('private_owned_proxy_directory_required');
const target = `gui/${config.uid}/${config.label}`;
const args = [config.node_binary, deployed, config.listen_url, config.upstream_url];
function run(args) {
  const result = spawnSync('/bin/launchctl', args, {encoding: 'utf8'});
  if (result.error || result.status !== 0) throw new Error('launchctl_operation_failed');
}
const loaded = spawnSync('/bin/launchctl', ['print', target], {encoding: 'utf8'});
if (loaded.error || (loaded.status !== 0 && !loaded.stderr.includes('Could not find service')))
  throw new Error('proxy_service_inspection_failed');
if (loaded.status === 0) {
  if (!loaded.stdout.includes(deployed) || !loaded.stdout.includes(config.plist)) throw new Error('loaded_proxy_identity_mismatch');
  const block = loaded.stdout.match(/\n\s*arguments = \{([\s\S]*?)\n\s*\}/);
  const activeArgs = block?.[1].split('\n').map(line => line.trim()).filter(Boolean);
  if (JSON.stringify(activeArgs) !== JSON.stringify(args)) throw new Error('proxy_config_changed_unload_before_redeploy');
}
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${escape(config.label)}</string>
<key>ProgramArguments</key><array>${args.map(arg => `<string>${escape(arg)}</string>`).join('')}</array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>WorkingDirectory</key><string>${escape(config.directory)}</string>
<key>StandardOutPath</key><string>${escape(path.join(config.directory, 'stdout.log'))}</string>
<key>StandardErrorPath</key><string>${escape(path.join(config.directory, 'stderr.log'))}</string>
<key>Umask</key><integer>63</integer>
</dict></plist>
`;
fs.writeFileSync(deployed, fs.readFileSync(source), {mode: 0o600});
fs.writeFileSync(path.join(config.directory, 'config.json'), JSON.stringify(config, null, 2) + '\n', {mode: 0o600});
fs.writeFileSync(config.plist, plist, {mode: 0o600});
if (loaded.status === 0) run(['kickstart', '-k', target]);
else run(['bootstrap', `gui/${config.uid}`, config.plist]);
console.log(JSON.stringify({status: 'proxy_deployed_health_unverified', listen_url: config.listen_url, backup: backupPath}));
