#pragma once

#include <QGuiApplication>
#include <QIcon>
#include <QSettings>

inline void set_application_icon() {
    QGuiApplication::setWindowIcon(QIcon(QStringLiteral(":/guihtop/icon.png")));
}

inline QString skin_preference() {
    QSettings settings(QStringLiteral("guiHTOP"), QStringLiteral("guiHTOP"));
    return settings.value(QStringLiteral("skin"), QStringLiteral("htop")).toString();
}

inline void save_skin_preference(const QString &skin) {
    QSettings settings(QStringLiteral("guiHTOP"), QStringLiteral("guiHTOP"));
    settings.setValue(QStringLiteral("skin"), skin);
}
