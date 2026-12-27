# Android APK 与覆盖更新

在 Windows 编辑器中保存作品，打开「游戏导出」，选择 Android 和 APK。导出名称填「夜航」时，编辑器会在所选位置生成 `夜航/夜航.apk`。将该文件交给测试人员即可。目标设备需支持 OpenGL ES 3.0，安装包包含 ARM64、ARMv7 和 x86-64 架构。

## 选择签名方式

仅需试装一次时，保留「APK（临时测试签名）」。每次导出都会新建临时证书。同一份 APK 可以反复分发，但后一次导出的 APK 无法覆盖前一次安装的应用。**卸载会清除应用的数据。** 如果旧包里的进度仍有用，请暂时保留旧包，给新包设置不同包名并行安装。两者不共享存档。

需要连续发布更新时，请从第一个版本起选择「APK（固定签名，可更新）」。

1. 首次发布时先确定包名，选「新建，首次发布」，两次输入相同密码，点击「新建签名文件…」。新密码使用 12 到 256 个英文字母、数字或半角符号。在作品及发布目录以外选择一个新文件名，已有文件不会被覆盖。新建的是一个含单把私钥的 PKCS#12 文件，证书有效期 30 年。
2. 将签名文件和密码分别安全备份。工程只保存证书的公开 SHA-256 指纹，不含签名文件、签名路径和密码。按 Ctrl+S 保存作品，完成发布检查后导出。请只分发 APK，不要分发签名文件。验证只供本次导出，10 分钟后、关闭设置或切换平台后需重新验证。
3. 再次发布时保留作品 ID、应用包名和原证书，递增「Android 版本号」，换用新的输出名称或目录。输入原密码，再点击「选择签名文件…」并选中原文件。已有文件须为只含一把私钥的 .p12 文件，文件和私钥密码相同。选择错误、过期或指纹不匹配的证书会阻止导出，不会代用临时证书。
4. 在测试设备上用第一版建立存档，不卸载，直接安装第二版。冷启动，检查读档和下一句。**能够覆盖安装不等于所有旧档都兼容**：只改版本号、输出名称等发布信息不影响存档指纹；修改剧情、作品名称或引用的素材后可能需要重新开始。发布前请用备份存档验证。

证书遗失无法从作品找回。如果实际在创建另一个应用，可在「证书指纹」里明确解除绑定，再修改包名并设置新证书。解除绑定不会删除原文件，也不能让新证书覆盖原包。

## 发布设置

- **包名**可留空。编辑器使用 `org.vns.game` 加作品 ID 的 SHA-256 前 24 个十六进制字符，作品改名后包名保持一致。手填时用英文句点分隔至少两段，每段以英文字母开头，其余字符可用英文字母、数字和下划线，例如 `cn.example.night_sailing`。
- **版本号**填写 1 至 2100000000 的整数，对应 Android 的 `versionCode`。作品的三段数字版本对应 `versionName`。
- **屏幕方向**支持横屏、竖屏和自动。自动模式尊重设备的旋转设置。游戏按作品画布比例显示，切换方向时请检查按钮位置、文字大小和留边。
- **联网权限**默认关闭。开启后应用清单会声明 `android.permission.INTERNET`。
- **图标**可选用作品的 PNG 图片。桌面启动器会按设备的图标蒙版裁切边缘，主要图形宜放在中央。游戏内中文默认使用设备系统字体，也可在作品中指定有分发许可的字体。

## 本机工具

编辑器会自动查找工具。若未找到，请在「游戏导出 → Android → 本机工具」选择自己安装的 JDK 或 Android SDK 根目录。JDK 选含有 `release` 和 `bin` 的文件夹，不要选 `bin` 本身。Android SDK 选含有 `platform-tools` 和 `build-tools` 的文件夹。导出时会运行这些工具，只选择可信的安装目录。

选择成功后立即重新检查。选错目录或点取消会保留原设置。本机选择优先于环境变量，由编辑器单独记住，不会写入作品、模板或成品。「恢复自动查找」同时清除两项选择，重新按下表查找。命令行验收不读取编辑器偏好。

| 工具 | 查找方式 |
| --- | --- |
| Godot 4.8 Windows 标准版 | 沿用编辑器的 Godot 运行时。开发环境支持 `VNS_GODOT_EXE`。 |
| 同版本 `android_release.apk` | `VNS_GODOT_ANDROID_TEMPLATE` 指定完整文件路径，或放在 Godot 程序旁、其下的 `editor_data/export_templates/4.8.stable/`。 |
| Android SDK | `VNS_ANDROID_SDK` 指定 SDK 根目录。也会查找 Godot 程序旁的 `android/`、`ANDROID_HOME` 和 `ANDROID_SDK_ROOT`。同一目录中需要 Platform Tools、Build Tools 36.1.0、SDK Platform 36 和 Command-line Tools (latest)。 |
| JDK 17 或更高版本 | `VNS_ANDROID_JAVA_HOME`、`JAVA_HOME` 或 `PATH` 中的 JDK `bin` 目录。前两个变量填 JDK 根目录，目录中应有版本文件 `release`、`bin/java.exe` 和 `bin/keytool.exe`。 |

若提示缺少组件，打开 Android Studio 的 SDK Manager，在「SDK Platforms」勾选 Android 16 (API 36) 的 SDK Platform。在「SDK Tools」打开「Show Package Details」，选中 Android SDK Build-Tools 36.1.0、Android SDK Platform-Tools 和 Android SDK Command-line Tools (latest)。[Godot 4.8 按指定目录检查工具](https://github.com/godotengine/godot/blob/4.8-stable/editor/export/android_sdk_manager.cpp)，只装其他版本不能替代 36.1.0，无需卸载已有版本。

路径变量使用本机绝对路径。开发环境还会在 `VNS_GODOT_SDK` 或相邻的 `../godot-lab/sdk` 中查找模板与 Android SDK。更新环境变量后从该环境重新启动编辑器，点击「重新检查」。

## 产物与验收

编辑器从发布清单创建一次性 Godot 工程，保留播放器读取的原始图片、声音、字体、视频和标题动画数据。Godot 使用预编译模板离线导出未签名包，Android SDK 完成签名和校验。检查覆盖成品证书指纹、APK v2 签名、16 KB 原生库文件对齐、包名、版本、启动入口、方向、联网权限、引擎架构和素材清单。导出结束后清理临时工程和工作副本，不删除作者保管的签名文件。尚不支持 AAB 或直接提交应用商店。

在 `editor` 目录统一验收时执行以下命令。

```powershell
node --import tsx --test tests/godot-release-android.test.ts
node --import tsx scripts/verify-godot-android.ts
```

第二条命令通过公共发布入口导出两份临时签名 APK 和两份固定签名 APK，核对证书、安装清单、素材、图标、存档路径和指纹，检查错误密码、证书不一致及重名保护。脚本结束时移除隔离文件。设备实机验收需另用测试作品正常导出，检查安装、启动、触摸推进、中文、旋转、后台恢复和跨进程读档。
