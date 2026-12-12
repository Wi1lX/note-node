# 读懂 main.rs（Rust 语法入门）

> 目标：让你能**看懂**这 114 行，不需要会写。

---

## 0. 先消除误会：这不是 Java

| | Java | Rust（你这份） |
|---|---|---|
| 运行方式 | 编译成字节码，跑在 JVM 上 | 直接编译成机器码 → exe |
| 有没有虚拟机 | 有 | **没有** |
| 内存管理 | 垃圾回收（GC） | 编译期检查所有权，没有 GC |
| 典型长相 | public class Main { public static void main... } | fn main() { ... } |

Rust 更接近 **C++**：无虚拟机、产物是原生程序。区别是 Rust 在**编译时**就检查内存安全，所以不会有空指针崩溃和内存泄漏，代价是编译器很啰嗦。

---

## 1. 语法速查表（只列你文件里出现的）

| 写法 | 含义 | 类比 |
|---|---|---|
| fn 名字(参数) -> 返回类型 { } | 定义函数 | C 的 int f(int x) |
| let x = 1; | 定义变量（默认不可改） | Java 的 final int x |
| let mut x = 1; | 定义可修改的变量 | C 的 int x |
| Result<成功, 失败> | 「要么成功要么失败」 | Java 的 throws，但写在类型里 |
| Ok(值) / Err(错误) | 成功 / 失败 | — |
| ?（问号） | 失败就立刻返回 Err，成功就取值继续 | 省掉一堆 if |
| Option<T> = Some(x) / None | 可能有、可能没有 | Java 的 Optional，但无 null |
| if let Ok(x) = ... | 成功就取出值 | 模式匹配 |
| &str | 借来的字符串 | C 的 const char* |
| String | 拥有的字符串 | C++ 的 std::string |
| .map_err(|e| e.to_string()) | 把错误类型转成字符串 | 错误适配器 |
| |e| ... | 闭包（匿名函数） | Java 的 lambda |
| format!("{}.json", x) | 拼字符串 | sprintf |
| Vec<String> | 列表 | ArrayList<String> |
| const BAD: &[char] = &[...] | 常量数组 | static const char[] |
| .chars().map(...).collect() | 逐字符处理再收集 | 流式处理 |
| #[tauri::command] | 标记「给前端调用」 | 注解 |
| .expect("...") | 失败就崩溃并打印这句 | assert 的亲戚 |

---

## 2. 逐块精读

### 第 1 行：编译指令

    #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

- 开头带感叹号 = 作用于整个文件的属性
- cfg_attr(条件, 属性) = 满足条件时加上该属性
- not(debug_assertions) = 「不是调试构建」（即 release）
- windows_subsystem = "windows" = 图形程序，不弹黑色控制台

> 这就是为什么你双击 exe 看不到黑框。

### 第 3–4 行：导入

    use std::fs;
    use std::path::PathBuf;

和 Java 的 import 一样：把标准库的「文件系统」和「路径类型」拿进来。

### 第 10 行：函数签名

    fn vault_dir() -> Result<PathBuf, String> {

- fn 定义函数
- -> Result<PathBuf, String> 表示可能成功（PathBuf）也可能失败（String 错误信息）
- **函数的返回值自己就写着「我可能失败」**

### 第 11–12 行：读环境变量

    if let Ok(custom) = std::env::var("NODENOTE_VAULT") {
        if !custom.trim().is_empty() {

- env::var 返回 Result
- if let Ok(custom) = ... 成功就把值绑给 custom，失败就跳过
- `!` 取反：不是空字符串

### 第 14 行：一气呵成的错误处理

    fs::create_dir_all(d.join("canvases")).map_err(|e| e.to_string())?;

从左到右：

1. d.join("canvases")：拼路径
2. fs::create_dir_all：创建目录，返回 Result
3. .map_err(|e| e.to_string())：把错误类型转成 String
4. ?：失败就整个函数返回 Err，成功就继续

> ? 是 Rust 最常用的语法糖，没有它这里要写 4 行 if。

### 第 20–21 行：拿到 exe 所在目录

    if let Ok(exe) = std::env::current_exe() {
        if let Some(base) = exe.parent() {

- current_exe() 返回当前程序的完整路径
- .parent() 取上一级，返回 Option（因为可能没有）
- if let Some(base) = ... 有就使用

> Option 的意义：用类型告诉你「可能没有」，逼你处理。
> C 里这种情况常返回 NULL，忘了判断就崩。

### 第 23 行：两个目录都建得出来才算可用

    if fs::create_dir_all(...).is_ok() && fs::create_dir_all(...).is_ok() {

### 第 36–39 行：一个完整的函数

    fn sanitize(name: &str) -> String {
        const BAD: &[char] = &['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
        name.chars().map(|c| if BAD.contains(&c) { '_' } else { c }).collect()
    }

- name: &str = 借来的字符串，不复制
- name.chars() = 拆成一个个字符
- .map(|c| ...) = 对每个字符做转换（|c| 是闭包参数）
- .collect() = 收集回 String

> 大白话：**把文件名里不能用的符号全换成下划线**。
> 因为画布名如果叫 a/b，直接当文件名会创建子目录甚至报错。

### 第 41–44 行：被前端调用的函数

    #[tauri::command]
    fn vault_path() -> Result<String, String> {
        Ok(vault_dir()?.to_string_lossy().to_string())
    }

- #[tauri::command] = 告诉 Tauri 这个函数可以被前端 JS 调用
- vault_dir()? = 调用上面的函数，失败就往外传
- to_string_lossy() = 转字符串，遇到坏字符不崩，用替代符

前端这样调用它（名字必须对上）：

    const path = await window.__TAURI__.core.invoke('vault_path');

### 第 62–66 行：读文件

    #[tauri::command]
    fn load_canvas(name: String) -> Result<String, String> {
        let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&name)));
        fs::read_to_string(p).map_err(|e| e.to_string())
    }

三步：算路径 → 读文件 → 转换错误。注意 &name：sanitize 只要借用。

### 第 101–114 行：程序入口

    fn main() {
        tauri::Builder::default()
            .invoke_handler(tauri::generate_handler![ ... ])
            .run(tauri::generate_context!())
            .expect("error while running tauri application");
    }

- fn main() 程序从这里开始（和 C 一样）
- .invoke_handler(...) 注册哪些函数允许前端调用
- generate_handler![...] 宏，自动生成桥接代码
- .run(...) 开窗口、进入事件循环，直到你关窗口
- .expect("...") 启动失败就打印这句并退出

> 连续点号叫链式调用：对同一个东西依次做这些事。

---

## 3. 三个最重要的概念

### Result：失败是类型的一部分

    fn 读文件() -> Result<内容, 错误>

看到返回 Result，就必须处理失败。编译器不允许你忽略。

### Option：没有值也是一种值

    Option<String>   // Some("内容") 或 None

没有 null，所以不会「忘了判空」。

### ?：失败的快速通道

    let x = 可能失败的调用()?;

成功就继续，失败就立刻返回错误。一行顶五行。

---

## 4. 自己读一遍（练习）

对着 open_vault()（第 91–99 行）逐行说出含义：

    #[tauri::command]
    fn open_vault() -> Result<(), String> {
        let dir = vault_dir()?;
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }

提示：
- Result<(), String> 里的 () 是什么？（空元组 = 没有返回值）
- Command::new("explorer") 是不是在启动资源管理器？
- .arg(dir) 是把目录作为参数传过去

答案：用资源管理器打开数据目录；失败就返回错误字符串；成功返回「空」。

---

## 5. 你其实只需要看懂 3 个模式

| 模式 | 出现次数 | 含义 |
|---|---|---|
| fn x() -> Result<A, B> | 7 处 | 可能失败的操作 |
| ? | 十几处 | 失败就往上抛 |
| #[tauri::command] | 7 处 | 这个给前端用 |

**其余都是这两三个模式的组合。** 看懂它们，这 114 行就没有黑箱。
