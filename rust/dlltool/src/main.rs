// Stand-in for GNU dlltool: writes import libraries from the .def files rustc generates.
use ar_archive_writer::{write_import_library, COFFShortExport, MachineTypes};
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let get = |f: &str| a.iter().position(|x| x == f).and_then(|i| a.get(i + 1)).unwrap_or_else(|| panic!("missing {f}")).clone();
    let exports: Vec<_> = std::fs::read_to_string(get("-d")).expect("def file").lines().map(str::trim)
        .filter(|l| !l.is_empty() && *l != "EXPORTS" && !l.starts_with("LIBRARY") && !l.starts_with(';'))
        .map(|l| {
            let mut words = l.split_whitespace();
            let name = words.next().unwrap().trim_matches('"').to_string();
            let (mut ordinal, mut noname, mut data, mut import_name) = (0, false, false, None);
            while let Some(w) = words.next() {
                match w {
                    "NONAME" => noname = true,
                    "DATA" => data = true,
                    "==" => import_name = Some(words.next().expect("name after ==").trim_matches('"').to_string()),
                    w if w.starts_with('@') => ordinal = w[1..].parse().expect("ordinal"),
                    w => panic!("unsupported word {w} in {l}"),
                }
            }
            COFFShortExport { name, ext_name: None, symbol_name: None, import_name, export_as: None, ordinal, noname, data, private: false, constant: false }
        }).collect();
    let mut out = std::fs::File::create(get("-l")).expect("library file");
    write_import_library(&mut out, &get("-D"), &exports, MachineTypes::AMD64, true, false, &[]).expect("write library");
}
