import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import QtQuick.Layouts
import "qrc:/guihtop/gauge.js" as Gauge

Rectangle {
    id: card
    required property var payload
    property bool compact: false
    readonly property bool failed: payload?.ok === false
    readonly property var values: Gauge.gaugeValues(payload)
    readonly property color accent: failed ? "#40ff4757" : values.accent

    implicitHeight: body.implicitHeight + (compact ? 25 : 35)
    radius: 10
    border.color: failed ? accent : hover.hovered ? "#334c9aff" : "#1affffff"
    gradient: Gradient {
        GradientStop { position: 0; color: "#0bffffff" }
        GradientStop { position: 1; color: "#05ffffff" }
    }
    HoverHandler { id: hover }

    FontLoader { source: "qrc:/guihtop/Rajdhani-SemiBold.ttf"; onStatusChanged: dial.requestPaint() }
    FontLoader { source: "qrc:/guihtop/Rajdhani-Bold.ttf"; onStatusChanged: dial.requestPaint() }
    FontLoader { id: mono; source: "qrc:/guihtop/share-tech-mono.ttf" }

    Canvas {
        readonly property color accent: card.accent
        width: parent.width
        height: 11
        onWidthChanged: requestPaint()
        onAccentChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d")
            ctx.clearRect(0, 0, width, height)
            ctx.beginPath()
            ctx.moveTo(1, 10)
            ctx.arcTo(1, 1, 10, 1, 9)
            ctx.lineTo(width - 10, 1)
            ctx.arcTo(width - 1, 1, width - 1, 10, 9)
            ctx.strokeStyle = accent
            ctx.lineWidth = card.failed ? 1 : 2
            ctx.stroke()
        }
    }

    component CardLabel: Label {
        textFormat: Text.PlainText
        color: "#ebffffff"
    }

    component MonoLabel: CardLabel {
        font.family: mono.name || Theme.mono
    }

    component Reading: RowLayout {
        property alias title: name.text
        property alias value: reading.text
        property alias valueColor: reading.color
        property alias valueSize: reading.font.pixelSize
        property alias valueWeight: reading.font.weight
        Layout.fillWidth: true
        spacing: 6

        CardLabel {
            id: name
            Layout.fillWidth: true
            color: "#40ffffff"
            font.pixelSize: 9
            font.weight: Font.DemiBold
            font.letterSpacing: 0.5
        }

        MonoLabel {
            id: reading
            font.pixelSize: card.compact ? 10 : 12
            font.weight: Font.DemiBold
        }
    }

    component Metric: RowLayout {
        property alias title: name.text
        property alias value: reading.text
        property color valueColor: "#80ffffff"
        property real percent: 0
        property color firstColor: "#0891b2"
        property color lastColor: "#22d3ee"
        property real barHeight: 4
        Layout.fillWidth: true
        spacing: card.compact ? 4 : 8
        id: metric

        CardLabel {
            id: name
            Layout.minimumWidth: card.compact ? 28 : 36
            color: "#40ffffff"
            font.pixelSize: card.compact ? 8 : 9
            font.bold: true
            font.letterSpacing: 0.5
        }

        Rectangle {
            Layout.fillWidth: true
            implicitHeight: metric.barHeight
            radius: 4
            color: "#0fffffff"

            Rectangle {
                property real displayedPercent: Math.max(0, Math.min(100, metric.percent))
                width: parent.width * displayedPercent / 100
                height: parent.height
                radius: Math.min(parent.radius, height / 2, width / 2)
                gradient: Gradient {
                    orientation: Gradient.Horizontal
                    GradientStop { position: 0; color: metric.firstColor }
                    GradientStop { position: 1; color: metric.lastColor }
                }
                Behavior on displayedPercent {
                    NumberAnimation { duration: 600; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.25, 0.1, 0.25, 1, 1, 1] }
                }
            }
        }

        MonoLabel {
            id: reading
            Layout.minimumWidth: 80
            horizontalAlignment: Text.AlignRight
            color: metric.valueColor
            font.pixelSize: 11
            font.weight: Font.DemiBold
        }
    }

    ColumnLayout {
        id: body
        x: card.compact ? 15 : 17
        y: card.compact ? 14 : 18
        width: card.width - 2 * x
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.bottomMargin: card.compact ? 8 : 14
            spacing: 10

            CardLabel {
                text: card.failed ? card.payload.host : card.values.hostname
                Layout.maximumWidth: card.failed ? body.width : Math.max(0, body.width - uptime.implicitWidth - 20)
                elide: Text.ElideRight
                color: "#4c9aff"
                font.bold: true
                font.pixelSize: card.compact ? 12 : 14
            }

            CardLabel {
                visible: !card.failed && !!text
                text: card.values.model
                Layout.maximumWidth: card.compact ? 140 : 200
                elide: Text.ElideRight
                color: "#80ffffff"
                font.pixelSize: card.compact ? 10 : 11
            }

            Item { visible: !card.failed; Layout.fillWidth: true }

            MonoLabel {
                id: uptime
                visible: !card.failed
                text: card.values.uptime
                color: "#40ffffff"
                font.pixelSize: 10
            }
        }

        RowLayout {
            visible: card.failed
            Layout.fillWidth: true
            Layout.topMargin: 12
            Layout.bottomMargin: 4
            spacing: 12

            Rectangle {
                Layout.alignment: Qt.AlignTop
                implicitWidth: 28
                implicitHeight: 28
                radius: 14
                color: "#1fff4757"
                CardLabel {
                    anchors.centerIn: parent
                    text: "!"
                    color: "#ff4757"
                    font.bold: true
                    font.pixelSize: 14
                }
            }

            CardLabel {
                Layout.fillWidth: true
                Layout.alignment: Qt.AlignTop
                text: card.payload?.error || "Unknown error"
                wrapMode: Text.Wrap
                color: "#d9ff4757"
                font.pixelSize: 12
                lineHeight: 1.5
            }
        }

        RowLayout {
            visible: !card.failed
            Layout.fillWidth: false
            Layout.alignment: Qt.AlignHCenter
            Layout.topMargin: 4
            Layout.bottomMargin: 12
            spacing: 0

            Canvas {
                id: dial
                readonly property int diameter: Math.round(Math.max(90, Math.min(260, body.width * 0.4)))
                readonly property real usage: card.values.cpu ?? 0
                readonly property string accent: card.values.accent
                Layout.preferredWidth: diameter
                Layout.preferredHeight: diameter
                onAvailableChanged: requestPaint()
                onDiameterChanged: requestPaint()
                onUsageChanged: requestPaint()
                onAccentChanged: requestPaint()
                onPaint: {
                    const ctx = getContext("2d")
                    ctx.clearRect(0, 0, width, height)
                    Gauge.drawSportGauge(ctx, {
                        value: usage, label: "CPU LOAD", unit: "%", accentColor: accent, size: diameter
                    })
                }
            }

            ColumnLayout {
                Layout.fillWidth: false
                Layout.alignment: Qt.AlignTop
                Layout.topMargin: card.compact ? 4 : 8
                Layout.minimumWidth: card.compact ? 60 : 80
                spacing: card.compact ? 6 : 12

                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 3
                    Reading { title: "1m"; value: card.values.load[0] }
                    Reading { title: "5m"; value: card.values.load[1] }
                    Reading { title: "15m"; value: card.values.load[2] }
                }

                Reading {
                    title: "CPU"
                    value: card.values.temperature
                    valueColor: card.values.temperatureColor
                    valueSize: 13
                    valueWeight: Font.Bold
                }
            }
        }

        ColumnLayout {
            visible: !card.failed
            Layout.fillWidth: true
            spacing: 8

            Metric {
                title: "MEM"
                value: card.values.memoryText
                valueColor: card.values.memoryColor || "#80ffffff"
                percent: card.values.memory
                firstColor: "#6366f1"
                lastColor: "#a78bfa"
                barHeight: 8
            }
            Metric {
                visible: card.values.hasSwap
                title: "SWAP"
                value: card.values.swapText
                percent: card.values.swap
            }
            Metric {
                title: "DISK"
                value: card.values.diskText
                percent: card.values.disk
            }
        }
    }
}
