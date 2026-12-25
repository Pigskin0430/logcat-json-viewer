/**
 * logcat 行前缀规则（按顺序尝试，命中第一条即停）。
 *
 * 新增格式时只需往 BUILTIN_RULES 里加一项：
 *  - re：必须从行首匹配（^），用命名分组提取元信息（time / date / tag / level / pid / process 等，
 *        名称随意，除 ws 外的所有命名分组都会参与「是否属于同一条日志」的判断）；
 *  - 末尾必须有命名分组 ws，用来吃掉「级别 / TAG 之后、正文之前」的分隔空白（[ \t]*）。
 *    ws 的匹配长度 = 格式分隔符 + 正文分片恰好以空格开头时的额外空格；
 *    真正拼回时按同一组所有行里 ws 的最小长度作为分隔符长度，多余空格归还正文，
 *    这样即使分片恰好在字符串内部的空格处被切开也不会丢字符；
 *  - ws 之后剩下的整行内容就是 JSON 文本分片；
 *  - 不允许使用 g / y 标志。
 *
 * 正则只会在每行的行首执行一次，正常日志文本几乎不会误匹配。
 */
export const BUILTIN_RULES = [
  {
    id: 'studio-columns',
    name: 'Android Studio 列格式：时间 TAG 进程 级别 正文',
    // 14:11:10.309 DemoTag  com.example.demo       I  {"code":12000,...
    // 注意：不要在这里兼容「带日期的 时间 PID TID 级别 TAG: 正文」格式，否则会抢先匹配 threadtime-year
    re: /^(?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+(?<tag>\S+)\s+(?<process>\S+)\s+(?<level>[VDIWEFA])(?<ws>[ \t]+)/,
  },
  {
    id: 'threadtime',
    name: 'adb logcat -v threadtime：日期 时间 PID TID 级别 TAG: 正文',
    // 11-20 14:11:10.309  1234  5678 I DemoTag: {"code":12000,...
    re: /^(?<date>\d{2}-\d{2})\s+(?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+(?<pid>\d+)\s+(?<tid>\d+)\s+(?<level>[VDIWEFA])\s+(?<tag>[^:\s]+):(?<ws>[ \t]*)/,
  },
  {
    id: 'threadtime-year',
    name: '带年份的 threadtime：日期 时间 PID TID 级别 TAG: 正文',
    // 2024-11-20 14:11:10.309  1234  5678 I DemoTag: {"code":12000,...
    re: /^(?<date>\d{4}-\d{2}-\d{2})\s+(?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+(?<pid>\d+)\s+(?<tid>\d+)\s+(?<level>[VDIWEFA])\s+(?<tag>[^:\s]+):(?<ws>[ \t]*)/,
  },
  {
    id: 'studio-export',
    name: 'Android Studio 导出格式：日期 时间 PID-TID/进程 级别/TAG: 正文',
    // 2024-11-20 14:11:10.309  1234-5678/com.example.demo I/DemoTag: {"code":12000,...
    re: /^(?<date>\d{4}-\d{2}-\d{2})\s+(?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+(?<pid>\d+)(?:-\d+)?\/(?<process>\S*)\s+(?<level>[VDIWEFA])\/(?<tag>.+?):(?<ws>[ \t]*)/,
  },
  {
    id: 'brief',
    name: 'brief 格式：级别/TAG(PID): 正文',
    // I/DemoTag( 1234): {"code":12000,...
    re: /^(?<level>[VDIWEFA])\/(?<tag>[^(]+)\(\s*(?<pid>\d+)\):(?<ws>[ \t]*)/,
  },
];
