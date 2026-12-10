import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import "qrc:/guihtop/bars-format.js" as BarsFormat

Rectangle {
    id: card
    required property var payload
    property bool compact: false
    readonly property bool failed: payload?.ok === false
    readonly property var values: BarsFormat.barsValues(payload)
    readonly property real contentWidth: body.width

    implicitHeight: body.implicitHeight + (compact ? 18 : 30) + 2
    radius: 12
    color: "#d10a1220"
    border.color: failed ? "#40ff4757" : hover.hovered ? "#801e4b6e" : "#471e4b6e"
    HoverHandler { id: hover }

    FontLoader { id: rajdhani; source: "qrc:/guihtop/Rajdhani-SemiBold.ttf" }
    FontLoader { source: "qrc:/guihtop/Rajdhani-Bold.ttf" }

    component CardText: Label {
        textFormat: Text.PlainText
        color: "#ebffffff"
    }

    component RajdhaniText: CardText {
        font.family: rajdhani.name
        font.weight: Font.DemiBold
    }

    component Track: Rectangle {
        id: track
        required property real percent
        property color firstColor: "#0891b2"
        property color lastColor: "#22d3ee"
        implicitHeight: card.compact ? 6 : 8
        radius: 4
        color: "#0fffffff"
        Rectangle {
            width: track.width * Math.max(0, Math.min(track.percent, 100)) / 100
            height: track.height
            radius: Math.min(track.radius, height / 2, width / 2)
            gradient: Gradient {
                orientation: Gradient.Horizontal
                GradientStop { position: 0; color: track.firstColor }
                GradientStop { position: 1; color: track.lastColor }
            }
            Behavior on width {
                NumberAnimation { duration: 600; easing.type: Easing.BezierSpline; easing.bezierCurve: [0.25, 0.1, 0.25, 1, 1, 1] }
            }
        }
    }

    component PercentText: RajdhaniText {
        text: Math.round(card.values.cpu) + "%"
        color: "#73ffffff"
        font.pixelSize: card.compact ? 12 : Math.max(12, Math.min(16, card.contentWidth * 0.023))
    }

    component SubRow: ColumnLayout {
        default property alias rowContent: row.data
        Layout.fillWidth: true
        Layout.topMargin: card.compact ? 6 : 10
        spacing: card.compact ? 6 : 10
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: "#0dffffff" }
        RowLayout {
            id: row
            Layout.fillWidth: true
            spacing: 8
        }
    }

    component SubLabel: RajdhaniText {
        color: "#4dffffff"
        font.pixelSize: card.compact ? 9 : 10
        font.letterSpacing: 0.5
    }

    component SubValue: CardText {
        color: "#b8ffffff"
        font.pixelSize: card.compact ? 10 : 11
    }

    ColumnLayout {
        id: body
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: card.compact ? 15 : 21
        anchors.rightMargin: anchors.leftMargin
        anchors.topMargin: card.compact ? 11 : 17
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.bottomMargin: card.compact ? 4 : 10
            CardText {
                Layout.fillWidth: true
                text: (card.failed ? "◆ " + card.payload.host : card.values.model).toUpperCase()
                wrapMode: Text.Wrap
                font.pixelSize: Math.max(13, Math.min(20, card.contentWidth * 0.025))
                // CSS asks for 500, but Chromium renders it at Semibold weight on Windows.
                font.weight: Font.DemiBold
                font.letterSpacing: 0.6
            }
            CardText {
                visible: !card.failed
                text: card.values.uptime
                color: "#4dffffff"
                font.pixelSize: card.compact ? 10 : 11
            }
        }

        RowLayout {
            Layout.fillWidth: true
            Layout.bottomMargin: card.compact ? 8 : 12
            RajdhaniText {
                Layout.fillWidth: true
                text: card.failed ? "Error" : card.values.threads
                color: card.failed ? "#ff4757" : "#4dffffff"
                font.pixelSize: Math.max(14, Math.min(22, card.contentWidth * 0.03))
                font.weight: Font.Bold
                font.letterSpacing: 1
            }
            // Chromium draws U+1F321 as a plain Segoe UI Symbol glyph; Qt would pick the colour emoji.
            CardText {
                visible: !card.failed
                Layout.alignment: Qt.AlignBaseline
                text: "🌡 "
                color: temperature.color
                opacity: temperature.opacity
                font.family: "Segoe UI Symbol"
                font.pixelSize: temperature.font.pixelSize
            }
            RajdhaniText {
                id: temperature
                visible: !card.failed
                Layout.alignment: Qt.AlignBaseline
                text: card.values.temperature.replace("🌡 ", "")
                color: card.values.temperatureColor
                opacity: card.values.temperatureOpacity
                font.pixelSize: Math.max(14, Math.min(20, card.contentWidth * 0.027))
            }
        }

        CardText {
            visible: card.failed
            Layout.fillWidth: true
            Layout.topMargin: 8
            text: card.payload?.error || "Unknown error"
            color: "#ccff4757"
            wrapMode: Text.Wrap
            font.pixelSize: 12
        }

        ColumnLayout {
            visible: !card.failed && !card.compact
            Layout.fillWidth: true
            spacing: 6
            Track { Layout.fillWidth: true; percent: card.values.cpu }
            PercentText { Layout.alignment: Qt.AlignHCenter }
        }

        RowLayout {
            visible: !card.failed && card.compact
            Layout.fillWidth: true
            spacing: 10
            Track { Layout.fillWidth: true; percent: card.values.cpu }
            PercentText { Layout.minimumWidth: 32; horizontalAlignment: Text.AlignRight }
        }

        SubRow {
            visible: !card.failed
            SubLabel { text: card.values.memoryLabel }
            Track {
                Layout.fillWidth: true
                implicitHeight: card.compact ? 3 : 4
                percent: card.values.memory
                firstColor: "#6366f1"
                lastColor: "#a78bfa"
            }
            SubValue { text: card.values.memory + "%" }
        }

        SubRow {
            visible: !card.failed && card.values.hasSwap
            SubLabel { text: card.values.swapLabel }
            Track {
                Layout.fillWidth: true
                implicitHeight: card.compact ? 3 : 4
                percent: card.values.swap
            }
            SubValue { text: card.values.swap + "%" }
        }

        SubRow {
            visible: !card.failed
            SubLabel { text: "LOAD" }
            SubValue { text: card.values.load }
        }
    }
}
