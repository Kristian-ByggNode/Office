// Windows Script Host: read only the process ancestry and creation time.
var wmi = GetObject('winmgmts:root\\cimv2');
var items = new Enumerator(wmi.ExecQuery('SELECT ProcessId,ParentProcessId,CreationDate FROM Win32_Process'));
var rows = [];
for (; !items.atEnd(); items.moveNext()) {
  var item = items.item();
  var d = item.CreationDate;
  // DMTF timestamps carry a signed UTC offset in minutes.
  var started = d ? Date.UTC(+d.substr(0,4), +d.substr(4,2)-1, +d.substr(6,2),
    +d.substr(8,2), +d.substr(10,2), +d.substr(12,2), +d.substr(15,3)) - Number(d.substr(21))*60000 : 0;
  rows.push(item.ProcessId + ' ' + item.ParentProcessId + ' ' + started);
}
WScript.StdOut.WriteLine(rows.join('\r\n'));
