#pragma once

#include <QGuiApplication>
#include <QIcon>
#include <QStyleHints>
#include <QWindow>
#ifdef Q_OS_WIN
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <dwmapi.h>
#pragma comment(lib, "dwmapi.lib")
#endif
#include <QSettings>

inline void set_application_icon() {
    QGuiApplication::setWindowIcon(QIcon(QStringLiteral(":/guihtop/icon.png")));
}

// Dark palette for controls without explicit colours, also when Windows itself is in light mode.
inline void apply_desktop_style() {
    QGuiApplication::styleHints()->setColorScheme(Qt::ColorScheme::Dark);
}

// Qt 6.8 leaves the Windows title bar light even in dark mode, so ask DWM directly, as Electron does.
inline void use_dark_window_frames() {
#ifdef Q_OS_WIN
    const BOOL dark = TRUE;
    for (QWindow *window : QGuiApplication::topLevelWindows())
        DwmSetWindowAttribute(reinterpret_cast<HWND>(window->winId()), 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof dark);
#endif
}

inline QString skin_preference() {
    QSettings settings(QStringLiteral("guiHTOP"), QStringLiteral("guiHTOP"));
    return settings.value(QStringLiteral("skin"), QStringLiteral("htop")).toString();
}

inline void save_skin_preference(const QString &skin) {
    QSettings settings(QStringLiteral("guiHTOP"), QStringLiteral("guiHTOP"));
    settings.setValue(QStringLiteral("skin"), skin);
}
