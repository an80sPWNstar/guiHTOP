import QtQuick
import QtQuick.Layouts

// One host in the C4 skin: CPU/RAM meters over a grid of GPU cards. A host with no GPUs gets
// one card for its CPU (RAM in the fuel gauge, swap in the meter); a failed host keeps CorvetteCard.
Loader {
    id: host
    required property var payload
    required property real viewportHeight
    property bool compact: false

    readonly property bool hasGpus: payload?.ok === true && (payload.gpus?.length ?? 0) > 0
    readonly property bool cpuOnly: payload?.ok === true && !hasGpus
    readonly property int gpuCount: hasGpus ? payload.gpus.length : 0
    readonly property real minCard: compact ? 200 : 240
    readonly property int columns: Math.max(1, Math.min(gpuCount, Math.floor((width + 16) / (minCard + 16))))

    readonly property real cpuPct: payload?.cpu?.usage ?? 0
    readonly property string cpuText: payload?.cpu?.usage == null ? "—" : Math.round(payload.cpu.usage) + "%"
    readonly property real ramTotal: payload?.memory?.total ?? 0
    readonly property real ramUsed: payload?.memory?.used ?? 0
    readonly property real ramPct: ramTotal ? ramUsed / ramTotal * 100 : 0
    readonly property string ramText: ramTotal ? gib(ramUsed) + "/" + gib(ramTotal) + "G" : "—"

    // kB to GiB: whole numbers from 100 up, one decimal below.
    function gib(kb) {
        const v = kb / 1048576
        return v >= 100 ? String(Math.round(v)) : v.toFixed(1)
    }

    FontLoader { id: rajdhani; source: "qrc:/guihtop/Rajdhani-Bold.ttf" }
    FontLoader { id: dseg14; source: "qrc:/guihtop/DSEG14Classic-Regular.ttf" }

    component HostMeter: RowLayout {
        id: meter
        required property string label
        required property real pct
        required property color barColor
        required property string value
        spacing: 6

        Text {
            Layout.alignment: Qt.AlignVCenter
            text: meter.label
            color: "#8cffb000"
            font.family: rajdhani.name
            font.bold: true
            font.pixelSize: 11
            font.letterSpacing: 1
        }
        Rectangle {
            Layout.alignment: Qt.AlignVCenter
            Layout.preferredWidth: 54
            Layout.preferredHeight: 10
            color: "#0d0a04"
            border.width: 1
            border.color: "#4dff8c00"
            Rectangle {
                x: 1
                y: 1
                width: (parent.width - 2) * Math.max(0, Math.min(100, meter.pct)) / 100
                height: parent.height - 2
                color: meter.barColor
                Behavior on width { NumberAnimation { duration: 600 } }
            }
        }
        Text {
            Layout.alignment: Qt.AlignVCenter
            text: meter.value
            color: "#ffb000"
            font.family: dseg14.name
            font.pixelSize: 10
            font.letterSpacing: 0.5
        }
    }

    sourceComponent: hasGpus ? cards : cpuOnly ? cpuCard : fallback

    Component {
        id: fallback
        CorvetteCard {
            payload: host.payload
            viewportHeight: host.viewportHeight
        }
    }

    Component {
        id: cpuCard
        C4GpuCard {
            width: host.width
            viewportHeight: host.viewportHeight
            gpu: ({
                index: 0,
                name: host.payload.cpu?.model || host.payload.system?.hostname || host.payload.host,
                util: host.payload.cpu?.usage ?? null,
                temp: host.payload.cpu?.temp ?? null,
                memUsed: host.payload.memory?.used != null ? host.payload.memory.used * 1024 : null,
                memTotal: host.payload.memory?.total ? host.payload.memory.total * 1024 : null,
                powerDraw: null,
                powerLimit: null
            })
            badge: "C"
            fuelLabel: "RAM"
            meterLabel: "SWAP"
            meterUnit: "%"
            readonly property bool hasSwap: (host.payload.swap?.total ?? 0) > 0
            meterValue: hasSwap ? (host.payload.swap.percent ?? null) : null
            meterPct: hasSwap ? (host.payload.swap.percent ?? 0) : 0
        }
    }

    Component {
        id: cards
        ColumnLayout {
            width: host.width
            spacing: 12

            RowLayout {
                Layout.fillWidth: true
                spacing: 14
                HostMeter { label: "CPU"; pct: host.cpuPct; barColor: "#ffb000"; value: host.cpuText }
                HostMeter { label: "RAM"; pct: host.ramPct; barColor: "#ff8c00"; value: host.ramText }
            }

            // Columns fill equally, which is what repeat(auto-fit, minmax(MIN, 1fr)) gives.
            GridLayout {
                Layout.fillWidth: true
                columns: host.columns
                columnSpacing: 16
                rowSpacing: 16

                Repeater {
                    model: host.payload.gpus
                    C4GpuCard {
                        required property var modelData
                        Layout.fillWidth: true
                        gpu: modelData
                        viewportHeight: host.viewportHeight
                    }
                }
            }
        }
    }
}
