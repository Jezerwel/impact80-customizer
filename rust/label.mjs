// Gives the program its icon, name and version, which Rust alone cannot do without a resource compiler.
import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../app/package.json', import.meta.url)), ResEdit = require('resedit');
const file = process.argv[2], version = fs.readFileSync(new URL('Cargo.toml', import.meta.url), 'utf8').match(/^version = "(\d+)\.(\d+)\.(\d+)"/m).slice(1).map(Number);
if (JSON.parse(fs.readFileSync(new URL('package.json', import.meta.url))).version !== version.join('.')) throw new Error('Cargo.toml and package.json have different versions');
const exe = ResEdit.NtExecutable.from(fs.readFileSync(file)), res = ResEdit.NtExecutableResource.from(exe);
const icons = ResEdit.Data.IconFile.from(fs.readFileSync(new URL('icon.ico', import.meta.url))).icons.map(i => i.data);
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icons);
const info = ResEdit.Resource.VersionInfo.createEmpty(); info.lang = 1033;
info.setFileVersion(...version, 0, 1033); info.setProductVersion(...version, 0, 1033);
info.setStringValues({ lang: 1033, codepage: 1200 }, { FileDescription: 'Impact 80 customizer', ProductName: 'Impact 80 customizer', CompanyName: 'Impact 80 customizer', OriginalFilename: 'Impact 80 customizer.exe' });
info.outputToResourceEntries(res.entries); res.outputResource(exe); fs.writeFileSync(file, Buffer.from(exe.generate()));
