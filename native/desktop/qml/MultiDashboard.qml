import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import QtQuick.Layouts
import "qrc:/guihtop/dash-format.js" as Format

GridLayout {
    id: grid
    required property var labels
    required property var hosts
    required property bool showHolders
    signal picked(int hostIndex)

    columns: Math.max(1, Math.floor((width + columnSpacing) / (360 + columnSpacing)))
    columnSpacing: 14
    rowSpacing: 14
    uniformCellWidths: true

    component Mono: Label {
        color: "#80ffffff"
        font.family: Theme.mono
        font.pixelSize: 10
        textFormat: Text.PlainText
    }

    Repeater {
        model: grid.labels

        DashboardCard {
            id: card
            required property int index
            required property string modelData
            readonly property var entry: grid.hosts[index]
            readonly property var sample: entry?.latest ?? null
            readonly property bool failed: sample !== null && !sample.ok
            readonly property var history: entry?.history ?? []
            readonly property var lastPoint: history[history.length - 1]
            readonly property var memory: sample?.memory
            readonly property int gpuCount: sample?.gpus?.length ?? 0
            // Memory totals vary every tick. Only changes to displayed attribution affect the strip.
            readonly property string holderSignature: grid.showHolders && !failed
                ? JSON.stringify((sample?.gpus ?? []).map(gpu => Format.vramHolder(gpu.holder, false)))
                : "[]"
            readonly property var holders: JSON.parse(holderSignature)
            readonly property color cpuColor: "#4c9aff"

            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            alignContentTop: true
            contentSpacing: 7
            border.color: pick.hovered || pick.visualFocus ? "#2effffff" : "#1affffff"

            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Rectangle {
                    Layout.preferredWidth: 7
                    Layout.preferredHeight: 7
                    radius: 4
                    color: card.failed ? "#ff4757" : card.sample ? "#00d4aa" : "#40ffffff"
                }
                Label {
                    Layout.maximumWidth: Math.max(0, grid.cellWidth - 72)
                    text: card.modelData
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    font.bold: true
                    font.pixelSize: 14
                }
                Mono {
                    Layout.fillWidth: true
                    visible: !card.failed
                    color: "#40ffffff"
                    text: (card.sample?.hostinfo?.os || "—") + " · " + (card.sample?.hostinfo?.ip || "—")
                    elide: Text.ElideRight
                }
                Mono {
                    visible: !card.failed
                    color: card.cpuColor
                    font.pixelSize: 14
                    font.bold: true
                    text: card.sample?.cpu?.usage != null ? Math.round(card.sample.cpu.usage) + "%" : "--"
                }
            }

            Label {
                visible: card.failed
                Layout.fillWidth: true
                text: card.sample?.error || "Unknown error"
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                font.pixelSize: 16
            }

            HistoryGraph {
                visible: !card.failed
                Layout.fillWidth: true
                implicitHeight: 56
                fixedMaximum: 100
                series: card.sample ? [card.history.map(point => point.cpu ?? 0)] : []
                seriesColors: [card.cpuColor]
            }

            RowLayout {
                visible: !card.failed
                Layout.fillWidth: true
                spacing: 8
                Mono {
                    Layout.preferredWidth: 42
                    font.pixelSize: 11
                    text: "mem"
                }
                MetricBar {
                    Layout.fillWidth: true
                    fillColor: "#f5a623"
                    // Electron's waiting card leaves the fill at its CSS block width.
                    percent: card.sample ? card.memory?.percent ?? 0 : 100
                }
                Mono {
                    Layout.preferredWidth: 88
                    horizontalAlignment: Text.AlignRight
                    font.pixelSize: 11
                    text: !card.sample ? "--"
                        : card.memory?.used == null || card.memory?.total == null ? "-- / --"
                        : Format.fmtBytes(card.memory.used * 1024) + " / " + Format.fmtBytes(card.memory.total * 1024)
                }
            }

            RowLayout {
                visible: !card.failed
                Layout.fillWidth: true
                spacing: 14
                Mono {
                    text: "▼ " + (card.lastPoint?.rx == null ? "--" : Format.fmtRate(card.lastPoint.rx))
                        + " ▲ " + (card.lastPoint?.tx == null ? "--" : Format.fmtRate(card.lastPoint.tx))
                }
                Mono {
                    readonly property var load: card.sample?.system?.loadAvg?.[0]
                    text: "load " + (Number.isFinite(load) ? load.toFixed(2) : "—")
                }
                Mono { text: (card.sample?.cpu?.logicalCores ?? 0) + " cores" }
                Mono {
                    visible: card.gpuCount > 0
                    text: !card.lastPoint ? "--" : card.gpuCount + "× GPU "
                        + (card.lastPoint.gpu == null ? "--" : Math.round(card.lastPoint.gpu) + "%")
                }
            }

            ColumnLayout {
                visible: card.holders.length > 0
                Layout.fillWidth: true
                spacing: 6
                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: "#0fffffff"
                }
                Flow {
                    id: holderStrip
                    Layout.fillWidth: true
                    spacing: 14
                    Repeater {
                        model: card.holders.length
                        VramHolder {
                            required property int index
                            width: Math.min(implicitWidth, holderStrip.width)
                            holder: card.holders[index] ?? Format.vramHolder(null, false)
                            gpuIndex: index
                        }
                    }
                }
            }

            Button {
                id: pick
                parent: card
                // Keep the model labels in front so they can receive hover events.
                z: -1
                anchors.fill: parent
                text: card.modelData
                hoverEnabled: true
                background: null
                contentItem: Item {}
                onClicked: grid.picked(card.index)
            }
        }
    }

    readonly property real cellWidth: (width - (columns - 1) * columnSpacing) / columns
    Repeater {
        model: Math.max(0, grid.columns - grid.labels.length)
        Item {
            Layout.fillWidth: true
            Layout.preferredWidth: 1
        }
    }
}
