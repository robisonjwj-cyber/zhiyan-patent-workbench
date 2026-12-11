# 知研图标

本项目原创几何图标：蓝色圆角底板、白色折角文档、青色知识节点。SVG 不引用字体、远程资源或第三方图标。

- icon.svg：可编辑矢量源文件。
- icon.png：1024×1024，透明圆角，供程序窗口和项目展示使用。
- icon.ico：16、24、32、48、64、128、256像素，供 Windows EXE 使用。

在仓库根目录运行 `npm run icons` 可重新生成 PNG 和 ICO。原创图标按 GPL-3.0-only 提供，完整条款见仓库根目录 LICENSE。修改后运行 `npm run package`，再执行 `node tests/release-icons.mjs` 检查主程序与便携 EXE 内的实际图标资源。
