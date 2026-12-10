pragma Singleton
import QtQuick

QtObject {
    // Electron's --mono stack. "monospace" alone is not a family name on Windows, where Qt then falls back to Segoe UI.
    readonly property string mono: {
        const installed = Qt.fontFamilies()
        const wanted = ["Cascadia Code", "Consolas", "Courier New", "DejaVu Sans Mono", "Liberation Mono", "Menlo"]
        return wanted.find(family => installed.includes(family)) ?? "monospace"
    }
}
