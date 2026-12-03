import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "qrc:/guihtop/corvette-format.js" as Corvette

Rectangle {
    id: card
    required property var payload
    required property real viewportHeight
    readonly property bool failed: payload?.ok === false
    readonly property var values: Corvette.corvetteValues(payload)
    readonly property color orange: "#ff8c00"
    readonly property color dimOrange: "#66ff8c00"
    readonly property real borderWidth: failed ? 1 : 0
    readonly property real padX: Math.max(10, Math.min(18, (width + 28) * 0.035, viewportHeight * 0.02))
    readonly property real padY: Math.max(8, Math.min(16, (width + 28) * 0.03, viewportHeight * 0.0171))
    readonly property real headerGap: Math.max(4, Math.min(14, body.width * 0.03, viewportHeight * 0.0171))
    readonly property real bodyMargin: Math.max(4, Math.min(10, body.width * 0.022, viewportHeight * 0.0126))
    readonly property real tachometerHeight: Math.max(70, Math.min(210, body.width * 0.42, viewportHeight * 0.2398))
    readonly property real sideWidth: Math.max(56, Math.min(152, body.width * 0.25, viewportHeight * 0.1427))

    implicitHeight: body.implicitHeight + 2 * (padY + borderWidth)
    color: failed ? "#0a0805" : "transparent"
    border.width: borderWidth
    border.color: "#4dff2e3e"
    radius: 12

    FontLoader { id: rajdhani; source: "qrc:/guihtop/Rajdhani-Regular.ttf" }
    FontLoader { source: "qrc:/guihtop/Rajdhani-Medium.ttf" }
    FontLoader { source: "qrc:/guihtop/Rajdhani-SemiBold.ttf" }
    FontLoader { source: "qrc:/guihtop/Rajdhani-Bold.ttf" }
    FontLoader { id: orbitron; source: "qrc:/guihtop/Orbitron.ttf" }
    FontLoader { id: digital; source: "qrc:/guihtop/DSEG14Classic-Regular.ttf" }
    FontLoader { id: mono; source: "qrc:/guihtop/share-tech-mono.woff2" }

    component CardLabel: Label {
        textFormat: Text.PlainText
        font.family: rajdhani.name
    }

    component InstrumentLabel: CardLabel {
        Layout.preferredHeight: 10
        color: card.dimOrange
        font.pixelSize: 8
        font.weight: Font.DemiBold
        font.letterSpacing: 1
    }

    component Segments: Item {
        id: instrument
        required property var segments
        property bool reversed: false
        property real minimumSegmentHeight: 3
        readonly property real segmentHeight: Math.max(minimumSegmentHeight,
            (height - (segments.length - 1) * 2) / segments.length)

        Repeater {
            model: instrument.segments.length
            Rectangle {
                required property int index
                readonly property real offset: index * (instrument.segmentHeight + 2)
                readonly property real segmentTop: instrument.reversed
                    ? instrument.height - instrument.segmentHeight - offset : offset
                y: Math.round(segmentTop)
                width: instrument.width
                height: Math.round(segmentTop + instrument.segmentHeight) - y
                radius: 2
                color: instrument.segments[index].color ?? Qt.rgba(1, 1, 1, 0.07)
                Behavior on color {
                    ColorAnimation { duration: 300; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.25, 0.1, 0.25, 1, 1, 1] }
                }
            }
        }
    }

    Canvas {
        width: 13
        height: card.height
        visible: card.failed
        onHeightChanged: requestPaint()
        onVisibleChanged: requestPaint()
        onPaint: {
            const ctx = getContext("2d")
            ctx.clearRect(0, 0, width, height)
            if (!visible)
                return
            ctx.fillStyle = "#ff2e3e"
            ctx.beginPath()
            ctx.moveTo(12, 1)
            ctx.quadraticCurveTo(1, 1, 1, 12)
            ctx.lineTo(1, height - 12)
            ctx.quadraticCurveTo(1, height - 1, 12, height - 1)
            ctx.quadraticCurveTo(4, height - 3, 4, height - 12)
            ctx.lineTo(4, 12)
            ctx.quadraticCurveTo(4, 3, 12, 1)
            ctx.fill()
        }
    }

    ColumnLayout {
        id: body
        x: card.padX + card.borderWidth
        y: card.padY + card.borderWidth
        width: card.width - 2 * x
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.preferredHeight: card.failed ? 21 : 23
            Layout.bottomMargin: card.headerGap
            spacing: 4
            CardLabel {
                Layout.alignment: Qt.AlignBaseline
                Layout.maximumWidth: Math.max(0, body.width - (card.failed ? 0 : uptime.implicitWidth + 4))
                text: card.failed ? card.payload.host : card.values.hostname
                elide: Text.ElideRight
                color: card.orange
                font.pixelSize: 16
                font.bold: true
            }
            CardLabel {
                id: uptime
                visible: !card.failed
                Layout.alignment: Qt.AlignBaseline
                text: card.values.uptime
                color: "#80ff8c00"
                font.family: orbitron.name
                font.pixelSize: 9
            }
            Item { Layout.fillWidth: true }
        }

        Label {
            visible: card.failed
            Layout.fillWidth: true
            Layout.minimumHeight: 120
            Layout.bottomMargin: card.bodyMargin
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            wrapMode: Text.Wrap
            textFormat: Text.PlainText
            text: card.payload?.error || "Unknown error"
            color: "#d9ff8a1e"
            font.pixelSize: 12
        }

        ColumnLayout {
            visible: !card.failed
            Layout.fillWidth: true
            Layout.bottomMargin: card.bodyMargin
            spacing: 0

            InstrumentLabel { text: "RPM X1000" }

            Segments {
                Layout.fillWidth: true
                Layout.preferredHeight: card.tachometerHeight
                segments: card.values.wedge
                reversed: true
                minimumSegmentHeight: 2
            }

            Item {
                id: rpmScale
                Layout.fillWidth: true
                Layout.preferredHeight: card.tachometerHeight
                Layout.topMargin: 4
                Repeater {
                    model: 7
                    CardLabel {
                        required property int index
                        x: index * (rpmScale.width - width) / 6
                        text: index
                        color: "#4dff8c00"
                        font.pixelSize: Math.round(Math.max(6, Math.min(10, body.width * 0.02, card.viewportHeight * 0.0114)))
                    }
                }
            }

            RowLayout {
                Layout.fillWidth: true
                Layout.preferredHeight: 45
                Layout.topMargin: 6
                spacing: 4
                CardLabel {
                    id: digits
                    Layout.alignment: Qt.AlignBaseline
                    text: card.values.cpu
                    color: card.orange
                    font.family: digital.name
                    font.pixelSize: 40
                    Canvas {
                        id: glow
                        anchors.fill: parent
                        anchors.margins: -20
                        Connections {
                            target: digits
                            function onTextChanged() { glow.requestPaint() }
                            function onFontChanged() { glow.requestPaint() }
                        }
                        onPaint: {
                            const ctx = getContext("2d")
                            ctx.clearRect(0, 0, width, height)
                            if (!digits.font.family)
                                return
                            ctx.save()
                            ctx.font = '40px "' + digits.font.family + '"'
                            ctx.textBaseline = "alphabetic"
                            ctx.shadowColor = "#80ff8c00"
                            ctx.shadowBlur = 20
                            ctx.fillStyle = card.orange
                            ctx.fillText(digits.text, 20, 20 + digits.baselineOffset)
                            ctx.restore()
                        }
                    }
                }
                CardLabel {
                    Layout.alignment: Qt.AlignBaseline
                    text: "% CPU"
                    color: card.dimOrange
                    font.pixelSize: 14
                    font.weight: Font.DemiBold
                }
                Item { Layout.fillWidth: true }
            }

            ColumnLayout {
                Layout.fillWidth: false
                Layout.preferredWidth: card.sideWidth
                spacing: 0

                InstrumentLabel { text: "TEMP" }
                Segments {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 58
                    Layout.topMargin: 4
                    segments: card.values.coolant
                }
                CardLabel {
                    Layout.topMargin: 4
                    Layout.preferredHeight: 16
                    text: card.values.temperature
                    color: "#ebffffff"
                    font.family: orbitron.name
                    font.pixelSize: 13
                    font.bold: true
                }

                InstrumentLabel {
                    Layout.topMargin: 8
                    text: "MEM"
                }
                Segments {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 80
                    Layout.topMargin: 4
                    segments: card.values.fuel
                }
                CardLabel {
                    Layout.topMargin: 4
                    Layout.preferredHeight: 11
                    text: card.values.memory
                    color: "#80ffffff"
                    font.family: mono.name
                    font.pixelSize: 10
                }
            }
        }

        Rectangle {
            visible: !card.failed
            Layout.fillWidth: true
            implicitHeight: 1
            color: "#1aff8c00"
        }
        RowLayout {
            visible: !card.failed
            Layout.fillWidth: true
            Layout.topMargin: 8
            Layout.preferredHeight: 12
            spacing: 8

            CardLabel {
                text: card.values.load
                color: "#59ff8c00"
                font.pixelSize: 10
                font.weight: Font.Medium
            }
            CardLabel {
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignRight
                elide: Text.ElideRight
                text: card.values.model
                color: "#59ff8c00"
                font.pixelSize: 10
                font.weight: Font.Medium
            }
        }
    }
}
