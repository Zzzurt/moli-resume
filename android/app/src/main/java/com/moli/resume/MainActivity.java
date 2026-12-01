package com.moli.resume;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/**
 * 墨历 MainActivity
 *
 * ===== 背景：Android WebView 不支持 env(safe-area-inset-*) =====
 * 那是 iOS Safari 的 CSS 特性，Android Chromium 未实现，取值恒为 0。
 * 而 targetSdk 35 在 Android 15+ 强制 edge-to-edge，Web 内容会画到状态栏下方，
 * 顶栏被系统时间/信号图标压住、点不到。纯 CSS 无解，必须原生量出 insets 喂给 Web。
 *
 * ===== 历史缺陷（已修）=====
 * v1：注入写在 onCreate + webView.post() —— 那时页面 JS 未就绪，
 *     且每次导航重建 context，注入的 :root 内联变量随之丢失 → 完全没生效。
 * v2：改用 addWebViewListener.onPageLoaded 注入，方向对；
 *     但 insets 只在 onCreate 挂一次监听，**首次回调常拿到 0**
 *     （window 尚未 attach / 被父容器提前消费），于是注入 0px，
 *     顶栏依旧重叠。
 *
 * ===== 本版做法（多重保险，任一成功即可）=====
 *  1. insets 监听挂在 **Activity 的 content 根容器**上（不是 WebView）——
 *     CoordinatorLayout 会先消费 insets，挂在子 View 上有拿不到的风险
 *  2. 每次 onApplyWindowInsets 都记录并注入（不再用"仅首次"判定）
 *  3. onPageLoaded / onPageStarted 时用 getRootWindowInsets() **主动再读一次**，
 *     不依赖监听是否触发过
 *  4. 注入同时写 --safe-inset-* 与最终变量 --safe-top/bottom/left/right，
 *     绕开 CSS 变量链在某些 ROM 内核上解析异常的可能
 *  5. 附带 ?debugInsets=1 页面内可视化，便于真机排障
 */
public class MainActivity extends BridgeActivity {

    /** 最近一次有效 insets（dp） */
    private int insTop = 0, insBottom = 0, insLeft = 0, insRight = 0;
    /** 是否已经从系统拿到过 insets（0 也可能是合法值，故单独标记） */
    private volatile boolean gotInsets = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 内容延伸到系统栏下方，由 Web 层按注入的变量留白
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        // 让内容画进刘海/挖孔区域，否则 insets 里没有 cutout 信息
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowInsets w = getWindow().getDecorView().getRootWindowInsets();
            if (getWindow().getAttributes() != null) {
                getWindow().getAttributes().layoutInDisplayCutoutMode =
                        android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            }
        }

        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        final WebView webView = getBridge() != null ? getBridge().getWebView() : null;

        /* ---------- 1. insets 监听挂到 root content ----------
           CoordinatorLayout（Capacitor 的根容器）会先处理 insets，
           挂在 WebView 上可能收不到。这里拿 android.R.id.content 的父级
           （即 DecorView 下的内容容器），它是 insets 分发的起点。 */
        final View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (v, windowInsets) -> {
                applyInsets(webView, windowInsets);
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        /* 兜底：同时监听 WebView 自身（某些 ROM 只在子 View 分发） */
        if (webView != null) {
            ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
                applyInsets(webView, windowInsets);
                return windowInsets;
            });
            webView.requestApplyInsets();
        }

        /* ---------- 2. 每次页面加载后重新注入 ----------
           WebView 导航会丢掉 :root 上的内联 CSS 变量，必须每页补一次。 */
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView view) {
                    refreshFromRoot(view);
                }

                @Override
                public void onPageStarted(WebView view) {
                    refreshFromRoot(view);
                }
            });
        }
    }

    /** 从 WindowInsetsCompat 中取出系统栏 + 刘海，换算 dp 后注入 */
    private void applyInsets(WebView webView, WindowInsetsCompat windowInsets) {
        Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
        float density = getResources().getDisplayMetrics().density;
        int top = Math.round(bars.top / density);
        int bottom = Math.round(bars.bottom / density);
        int left = Math.round(bars.left / density);
        int right = Math.round(bars.right / density);

        boolean changed = top != insTop || bottom != insBottom || left != insLeft || right != insRight;
        insTop = top;
        insBottom = bottom;
        insLeft = left;
        insRight = right;
        gotInsets = true;

        if (changed && webView != null) {
            inject(webView, top, bottom, left, right);
        }
    }

    /** 主动从 root window 读一次 insets（不依赖监听是否触发过） */
    private void refreshFromRoot(WebView webView) {
        if (webView == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                WindowInsets raw = webView.getRootWindowInsets();
                if (raw != null) {
                    WindowInsetsCompat compat = WindowInsetsCompat.toWindowInsetsCompat(raw, webView);
                    applyInsets(webView, compat);
                }
            }
        } catch (Throwable ignored) {
            // 读取失败就退回缓存值
        }
        // 无论读取是否成功，都用当前缓存值补一次（脚本标记版本保证幂等）
        inject(webView, insTop, insBottom, insLeft, insRight);
    }

    /**
     * 注入。脚本带版本标记，重复执行不会重复绑定事件；
     * 同时兼容 debugInsets=1 的可视化排障。
     */
    private void inject(WebView webView, int top, int bottom, int left, int right) {
        final String js =
                "(function(){"
                        + "var r=document.documentElement;if(!r)return;"
                        + "r.style.setProperty('--safe-inset-top','" + top + "px');"
                        + "r.style.setProperty('--safe-inset-bottom','" + bottom + "px');"
                        + "r.style.setProperty('--safe-inset-left','" + left + "px');"
                        + "r.style.setProperty('--safe-inset-right','" + right + "px');"
                        + "r.style.setProperty('--safe-top','" + top + "px');"
                        + "r.style.setProperty('--safe-bottom','" + bottom + "px');"
                        + "r.style.setProperty('--safe-left','" + left + "px');"
                        + "r.style.setProperty('--safe-right','" + right + "px');"
                        // 排障：URL 带 debugInsets=1 时在右下角显示实际注入值
                        + "if(/[?&]debugInsets=1/.test(location.search)){"
                        + "  var d=document.getElementById('__insets_dbg');"
                        + "  if(!d){d=document.createElement('div');d.id='__insets_dbg';"
                        + "    d.style.cssText='position:fixed;right:6px;bottom:6px;z-index:99999;"
                        + "background:#000;color:#0f0;font:12px/1.4 monospace;padding:4px 6px;"
                        + "border-radius:4px;pointer-events:none;opacity:.85';"
                        + "    document.body.appendChild(d);}"
                        + "  d.textContent='insetT=" + top + " B=" + bottom + " L=" + left + " R=" + right + "';"
                        + "}"
                        + "})();";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    /** 按应用深浅色切换状态栏图标颜色（深色底配浅色图标） */
    public void setStatusBarIconsDark(boolean dark) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int appearance = dark ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0;
                c.setSystemBarsAppearance(
                        appearance, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
            }
        } else {
            View decor = getWindow().getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (dark) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            } else {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }
}
