package com.moli.resume;

import android.content.Context;
import android.util.AttributeSet;
import android.view.ActionMode;

import com.getcapacitor.CapacitorWebView;

/**
 * 墨历编辑用 WebView：屏蔽 Android 系统自带的文本选择菜单（ActionMode）
 *
 * ===== 问题 =====
 * 在编辑器里长按选中文字，Web 层的悬浮工具栏（加粗/斜体/链接…）和
 * Android 系统的「剪切 / 复制 / 全选 / 分享」浮条会**同时弹出**，
 * 两者位置重叠，用户点不到自己想要的按钮。
 *
 * ===== 为什么只能在原生层解决 =====
 * - `-webkit-touch-callout: none` 是 iOS Safari 的属性，Android 完全不认；
 * - 只拦 JS 的 `contextmenu` 事件只能挡住「长按」这一条触发路径。
 *   Chromium 的 SelectionPopupControllerImpl 还会在
 *   「拖动选择手柄 / 窗口重新聚焦 / TextClassifier 异步回调」时
 *   重新弹出菜单，这些路径**不经过** contextmenu，JS 拦不住。
 * 所以必须重写 View 的 ActionMode 入口，从根上不创建。
 *
 * ===== 实现要点 =====
 * 1. 同时重写两个版本：
 *    - `startActionMode(Callback)`           —— API 11 起的老入口
 *    - `startActionMode(Callback, int type)` —— API 21 起 WebView 实际调用的入口
 *    只重写旧的会完全无效（这是社区最常踩的坑）。
 * 2. 返回 null = 不创建 ActionMode，系统菜单不会出现。
 *    文本选择本身、选择手柄都保留，只是不弹菜单条。
 * 3. 不碰 showContextMenu / onCreateContextMenu：
 *    那属于「上下文菜单」路径，本项目没有注册任何 context menu 项，
 *    拦它们收益低而误伤风险高（会连输入框的粘贴提示一起干掉）。
 *
 * 本类通过同名布局覆盖注入，只替换这个 WebView 实例，
 * 不影响 Capacitor Bridge 的其余能力（父类全部逻辑保留）。
 */
public class MoliWebView extends CapacitorWebView {

    public MoliWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    /**
     * 老入口（API 11+）。Android 5.0 之后 WebView 通常走带 type 的重载，
     * 但部分定制 ROM 仍会回落到这个签名，两个都拦才完整。
     */
    @Override
    public ActionMode startActionMode(ActionMode.Callback callback) {
        return null;
    }

    /** 新入口（API 21+）：WebView 选中文本时实际调用的是这个 */
    @Override
    public ActionMode startActionMode(ActionMode.Callback callback, int type) {
        return null;
    }
}
