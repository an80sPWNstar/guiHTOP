import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import QtQuick.Layouts
import "qrc:/guihtop/dash-format.js" as Format

ColumnLayout {
    id: single
    required property var entry
    required property bool showHolders
    required property var actionController
    readonly property var sample: entry?.latest?.ok ? entry.latest : null
    readonly property var history: entry?.history ?? []
    readonly property var perCore: sample?.cpu?.perCore ?? []
    readonly property var disks: sample?.disks ?? []
    readonly property var gpus: sample?.gpus ?? []
    readonly property var network: sample?.network ?? []
    readonly property color cpuColor: "#4c9aff"
    readonly property color memoryColor: "#f5a623"
    readonly property color receiveColor: "#00d4aa"
    readonly property color transmitColor: "#7ec8e3"
    readonly property color readColor: "#ffd60a"
    readonly property color writeColor: "#ff9500"
    property var driveSelections: new Map()
    readonly property var activeDrive: chooseDrive(disks, driveSelections.get(entry?.host))
    spacing: 14

    function chooseDrive(drives, name) {
        const selected = drives.find(drive => drive.name === name)
        if (selected)
            return selected
        const measured = drives.filter(drive => drive.capTotal != null)
        return measured.find(drive => drive.mount === "/" || /^C:/.test(drive.mount ?? ""))
            ?? measured.reduce((best, drive) => !best || drive.capTotal > best.capTotal ? drive : best, null)
            ?? drives[0] ?? null
    }

    function selectDrive(name) {
        const choices = new Map(driveSelections)
        choices.set(entry.host, name)
        driveSelections = choices
    }

    function line(key) {
        return history.map(point => point[key] ?? 0)
    }

    function driveLine(index) {
        return (entry?.driveHistory?.[activeDrive?.name] ?? []).map(point => point[index])
    }

    function netRate(key) {
        return Format.fmtRate(network.reduce((sum, nic) => sum + (nic[key] ?? 0), 0))
    }

    component HeaderText: Label {
        color: "#909297"
        font.pixelSize: 11
        font.bold: true
        font.letterSpacing: 2
        elide: Text.ElideRight
        textFormat: Text.PlainText
    }

    component Mono: Label {
        color: "#909297"
        font.family: Theme.mono
        font.pixelSize: 11
        elide: Text.ElideRight
        textFormat: Text.PlainText
    }

    component Reading: Mono {
        font.pixelSize: 15
        font.bold: true
    }

    component Legend: RowLayout {
        required property color markerColor
        required property string text
        spacing: 4
        Rectangle { Layout.preferredWidth: 8; Layout.preferredHeight: 8; radius: 2; color: parent.markerColor }
        Mono { text: parent.text; font.pixelSize: 10 }
    }

    component BarRow: RowLayout {
        required property string caption
        required property string value
        required property real percent
        required property color fillColor
        spacing: 8
        Mono { text: parent.caption; Layout.preferredWidth: 42 }
        MetricBar { Layout.fillWidth: true; percent: parent.percent; fillColor: parent.fillColor }
        Mono { text: parent.value; horizontalAlignment: Text.AlignRight; Layout.preferredWidth: 88; wrapMode: Text.WordWrap }
    }

    Rectangle {
        Layout.fillWidth: true
        implicitHeight: info.implicitHeight + 12
        radius: 6
        color: "#10141c"
        border.color: "#20242c"
        Flow {
            id: info
            anchors.fill: parent
            anchors.leftMargin: 14
            anchors.rightMargin: 14
            anchors.topMargin: 6
            spacing: 22
            Mono { text: "⬢"; color: "#ffc857" }
            Repeater {
                model: [
                    ["OS", single.sample?.hostinfo?.os],
                    ["kernel", single.sample?.hostinfo?.kernel],
                    ["arch", single.sample?.hostinfo?.arch],
                    ["up", Format.fmtUptime(single.sample?.system?.uptime)],
                    ["ip", single.sample?.hostinfo?.ip],
                    ["sshd", single.sample ? "connected" : "disconnected"]
                ]
                RowLayout {
                    required property var modelData
                    spacing: 7
                    Mono { visible: parent.modelData[0] !== "OS"; text: "·"; color: "#595d65"; Layout.rightMargin: 15 }
                    Mono { text: parent.modelData[0] }
                    Mono {
                        text: parent.modelData[1] || "—"
                        color: parent.modelData[0] === "sshd" ? (single.sample ? "#00d4aa" : "#ff4757") : "#ebebec"
                        font.bold: true
                    }
                }
            }
        }
    }

    GridLayout {
        id: grid
        Layout.fillWidth: true
        readonly property bool narrow: width <= 732
        columns: narrow ? 1 : 2
        rowSpacing: 14
        columnSpacing: 14

        DashboardCard {
            Layout.fillWidth: true
            Layout.fillHeight: !grid.narrow
            Layout.preferredWidth: 160
            Item {
                id: cpuHeading
                readonly property int spacing: 10
                Layout.fillWidth: true
                implicitHeight: Math.max(cpuTitle.implicitHeight, loadReading.implicitHeight, cpuReading.implicitHeight)
                HeaderText {
                    id: cpuTitle
                    anchors.left: parent.left
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, Math.max(0, cpuReading.x - loadReading.implicitWidth - 2 * cpuHeading.spacing))
                    text: "CPU · " + (single.sample?.cpu?.model ?? "Unknown CPU").toUpperCase()
                }
                Mono {
                    id: loadReading
                    readonly property var averages: single.sample?.system?.loadAvg
                    anchors.left: cpuTitle.right
                    anchors.leftMargin: cpuHeading.spacing
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, Math.max(0, cpuReading.x - cpuTitle.width - 2 * cpuHeading.spacing))
                    text: "load " + (averages?.map(value => value == null ? "—" : value.toFixed(2)).join(" ") ?? "—")
                    color: "#595d65"
                }
                Reading {
                    id: cpuReading
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    text: Math.round(single.sample?.cpu?.usage ?? 0) + "%"
                    color: single.cpuColor
                }
            }
            HistoryGraph {
                Layout.fillWidth: true
                implicitHeight: 90
                series: [single.line("cpu")]
                seriesColors: [single.cpuColor]
                fixedMaximum: 100
            }
            GridLayout {
                Layout.fillWidth: true
                columns: Math.max(1, Math.min(12, single.perCore.length))
                rowSpacing: 5
                columnSpacing: 5
                Repeater {
                    model: single.perCore
                    Rectangle {
                        id: meter
                        required property int index
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.preferredWidth: 30
                        implicitHeight: 34
                        radius: 3
                        color: "#161b23"
                        border.color: "#252a32"
                        Rectangle {
                            anchors.bottom: parent.bottom
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.margins: 1
                            height: meter.height * Math.max(0, Math.min(100, meter.modelData)) / 100
                            color: meter.modelData > 85 ? "#ff4757" : meter.modelData > 65 ? "#ffc857" : single.cpuColor
                            opacity: 0.75
                        }
                        Mono {
                            anchors.top: parent.top
                            anchors.topMargin: 1
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: meter.index
                            font.pixelSize: 8
                            color: "#60646b"
                        }
                    }
                }
            }
        }

        DashboardCard {
            Layout.fillWidth: true
            Layout.fillHeight: !grid.narrow
            Layout.preferredWidth: 100
            RowLayout {
                HeaderText { text: "MEMORY"; Layout.fillWidth: true }
                Reading {
                    text: Format.fmtBytes(single.sample?.memory?.used * 1024) + " / " + Format.fmtBytes(single.sample?.memory?.total * 1024)
                    color: single.memoryColor
                }
            }
            HistoryGraph {
                Layout.fillWidth: true
                series: [single.line("mem")]
                seriesColors: [single.memoryColor]
                fixedMaximum: 100
            }
            BarRow {
                Layout.fillWidth: true
                caption: "mem"
                percent: single.sample?.memory?.percent ?? 0
                value: percent + "%"
                fillColor: single.memoryColor
            }
            BarRow {
                Layout.fillWidth: true
                caption: "swap"
                percent: single.sample?.swap?.percent ?? 0
                value: Format.fmtBytes(single.sample?.swap?.used * 1024) + " · " + percent + "%"
                fillColor: "#ff4757"
            }
            Item { Layout.fillHeight: true }
        }

        DashboardCard {
            Layout.fillWidth: true
            Layout.columnSpan: grid.columns
            visible: single.gpus.length > 0
            RowLayout {
                spacing: 10
                HeaderText { text: "GPU · " + single.gpus.length + (single.gpus.length === 1 ? " DEVICE" : " DEVICES") }
                Legend { text: "util"; markerColor: single.cpuColor }
                Legend { text: "vram"; markerColor: single.memoryColor }
                Item { Layout.fillWidth: true }
                Reading { text: "avg " + Math.round(single.history[single.history.length - 1]?.gpu ?? 0) + "%"; color: single.cpuColor }
            }
            GridLayout {
                Layout.fillWidth: true
                columns: grid.narrow ? 1 : 2
                columnSpacing: 14
                rowSpacing: 14
                HistoryGraph {
                    Layout.fillWidth: grid.narrow
                    Layout.preferredWidth: 220
                    // The original narrow grid gives the canvas the full grid's intrinsic height.
                    implicitHeight: grid.narrow ? 120 + gpuRows.implicitHeight + 14 : 120
                    series: [single.line("gpu")]
                    seriesColors: [single.cpuColor]
                    fixedMaximum: 100
                }
                Flow {
                    id: gpuRows
                    Layout.fillWidth: true
                    spacing: grid.narrow ? 14 : 7
                    onPositioningComplete: {
                        if (!grid.narrow)
                            return
                        let first = 0
                        while (first < devices.count) {
                            const start = devices.itemAt(first)
                            let end = first + 1
                            while (end < devices.count && devices.itemAt(end).y === start.y)
                                ++end
                            const last = devices.itemAt(end - 1)
                            const offset = (width - last.x - last.width) / 2
                            for (let i = first; i < end; ++i)
                                devices.itemAt(i).rowOffset = offset
                            first = end
                        }
                    }
                    Repeater {
                        id: devices
                        model: single.gpus.length
                        ColumnLayout {
                            id: gpu
                            required property int index
                            readonly property var device: single.gpus[index]
                            property real rowOffset: 0
                            width: grid.narrow ? Math.min(implicitWidth, gpuRows.width) : gpuRows.width
                            spacing: 3
                            transform: Translate { x: grid.narrow ? gpu.rowOffset : 0 }

                            GridLayout {
                                readonly property real columnScale: Math.min(1, Math.max(0, width - 50) / 472)
                                Layout.fillWidth: true
                                columns: grid.narrow ? 1 : 6
                                columnSpacing: 10
                                rowSpacing: 6
                                Mono {
                                    Layout.fillWidth: grid.narrow
                                    Layout.preferredWidth: grid.narrow ? implicitWidth : parent.columnScale * 170
                                    text: gpu.device?.name ?? ""
                                    elide: Text.ElideRight
                                    font.bold: true
                                    color: "#ebebec"
                                }
                                MetricBar {
                                    Layout.fillWidth: true
                                    percent: gpu.device?.util ?? 0
                                    fillColor: single.cpuColor
                                }
                                Mono {
                                    Layout.fillWidth: grid.narrow
                                    Layout.preferredWidth: grid.narrow ? implicitWidth : parent.columnScale * 120
                                    horizontalAlignment: Text.AlignRight
                                    text: gpu.device?.util == null ? "— util" : Math.round(gpu.device.util) + "% util"
                                }
                                MetricBar {
                                    Layout.fillWidth: true
                                    percent: gpu.device?.memTotal ? 100 * gpu.device.memUsed / gpu.device.memTotal : 0
                                    fillColor: single.memoryColor
                                }
                                Mono {
                                    Layout.fillWidth: grid.narrow
                                    Layout.preferredWidth: grid.narrow ? implicitWidth : parent.columnScale * 130
                                    horizontalAlignment: Text.AlignRight
                                    text: Format.fmtBytes(gpu.device?.memUsed || 0) + " / " + Format.fmtBytes(gpu.device?.memTotal || 0)
                                }
                                Mono {
                                    readonly property var temperature: gpu.device?.temp
                                    Layout.fillWidth: grid.narrow
                                    Layout.preferredWidth: grid.narrow ? implicitWidth : parent.columnScale * 52
                                    horizontalAlignment: Text.AlignRight
                                    text: temperature == null ? "—" : temperature + "°C"
                                    color: temperature == null ? "#909297" : temperature > 80 ? "#ff4757"
                                        : temperature > 70 ? "#ffc857" : "#00d4aa"
                                    font.bold: true
                                }
                            }
                            VramHolder {
                                visible: single.showHolders
                                Layout.fillWidth: true
                                Layout.minimumWidth: 0
                                holder: Format.vramHolder(gpu.device?.holder, true)
                            }
                        }
                    }
                }
            }
        }

        DashboardCard {
            Layout.fillWidth: true
            Layout.fillHeight: !grid.narrow
            Layout.preferredWidth: 160
            RowLayout {
                spacing: 10
                HeaderText {
                    text: "NETWORK · " + (single.network.length === 1 ? single.network[0].name : single.network.length + " IFACES")
                    Layout.minimumWidth: 80
                }
                Legend { text: "rx"; markerColor: single.receiveColor }
                Legend { text: "tx"; markerColor: single.transmitColor }
                Item { Layout.fillWidth: true }
                Reading {
                    text: "▼ " + single.netRate("rxBps") + " · ▲ " + single.netRate("txBps")
                    color: single.receiveColor
                    font.pixelSize: 13
                }
            }
            HistoryGraph {
                Layout.fillWidth: true
                series: [single.line("rx"), single.line("tx")]
                seriesColors: [single.receiveColor, single.transmitColor]
            }
            Item { Layout.fillHeight: true }
        }

        DashboardCard {
            Layout.fillWidth: true
            Layout.fillHeight: !grid.narrow
            Layout.preferredWidth: 100
            RowLayout {
                HeaderText { text: "DISK" }
                Flow {
                    id: driveChips
                    Layout.fillWidth: true
                    Layout.preferredHeight: implicitHeight
                    spacing: 5
                    Repeater {
                        model: single.disks
                        Button {
                            required property var modelData
                            readonly property bool selected: single.activeDrive?.name === modelData.name
                            text: modelData.name
                            leftPadding: 9
                            rightPadding: 9
                            topPadding: 2
                            bottomPadding: 2
                            onClicked: single.selectDrive(modelData.name)
                            contentItem: Mono { text: parent.text; color: parent.selected ? single.readColor : "#909297"; font.pixelSize: 10 }
                            background: Rectangle {
                                radius: 10
                                color: parent.selected ? "#2e2a16" : "transparent"
                                border.color: parent.selected ? "#6d5c1a" : "#222733"
                            }
                        }
                    }
                }
                Reading {
                    text: single.activeDrive ? "R " + Format.fmtRate(single.activeDrive.readBps ?? 0)
                            + " · W " + Format.fmtRate(single.activeDrive.writeBps ?? 0) : "—"
                    color: single.readColor
                    font.pixelSize: 13
                    Layout.minimumWidth: implicitWidth
                }
            }
            HistoryGraph {
                Layout.fillWidth: true
                showGrid: true
                series: single.activeDrive ? [single.driveLine(0), single.driveLine(1)] : []
                seriesColors: [single.readColor, single.writeColor]
            }
            BarRow {
                Layout.fillWidth: true
                caption: "used"
                percent: single.activeDrive?.capPercent ?? 0
                fillColor: percent > 85 ? "#ff4757" : percent > 70 ? "#ffc857" : single.readColor
                value: single.activeDrive?.capTotal == null ? "—"
                    : Format.fmtBytes(single.activeDrive.capUsed) + " / " + Format.fmtBytes(single.activeDrive.capTotal)
            }
            Item { Layout.fillHeight: true }
        }

        ProcessPanel {
            Layout.fillWidth: true
            Layout.columnSpan: grid.columns
            hostName: single.entry?.host ?? ""
            sample: single.sample
            actionController: single.actionController
        }
    }
}
