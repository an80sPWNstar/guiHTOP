import QtQuick
import QtQuick.Controls.Basic
import GuiHTop
import QtQuick.Layouts

Item {
    id: line
    required property var holder
    property int gpuIndex: -1
    readonly property bool compact: gpuIndex >= 0
    readonly property color secondaryColor: "#80ffffff"
    readonly property color dimColor: "#40ffffff"
    readonly property real bytesWidth: bytes.visible ? bytes.implicitWidth + 6 : 0
    implicitWidth: fields.implicitWidth + bytesWidth
    implicitHeight: 16
    clip: true

    component Mono: Label {
        font.family: Theme.mono
        font.pixelSize: 10
        color: line.secondaryColor
        textFormat: Text.PlainText
    }

    RowLayout {
        id: fields
        anchors.verticalCenter: parent.verticalCenter
        width: Math.min(implicitWidth, Math.max(0, line.width - line.bytesWidth))
        spacing: line.compact ? 5 : 6

        Mono {
            visible: line.compact
            color: line.dimColor
            text: "GPU" + line.gpuIndex
        }
        Mono {
            id: badge
            text: line.holder.program.toUpperCase()
            font.pixelSize: 9
            font.letterSpacing: 1
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            leftPadding: 6
            rightPadding: 6
            Layout.preferredHeight: 16
            color: {
                switch (line.holder.kind) {
                case "llm": return "#00d4aa"
                case "sd": return "#f5a623"
                case "idle": return line.dimColor
                default: return line.secondaryColor
                }
            }
            background: Rectangle {
                color: "transparent"
                border.color: badge.color
                radius: 3
            }
        }
        Mono {
            id: name
            visible: line.holder.kind !== "idle"
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            text: line.holder.name
            color: "#ebffffff"
            elide: Text.ElideRight
            HoverHandler {
                id: modelHover
                blocking: false
                enabled: name.text.length > 0
            }
            ToolTip {
                visible: modelHover.hovered
                delay: 700
                contentItem: Label {
                    text: name.text
                    textFormat: Text.PlainText
                    color: "#161616"
                }
            }
        }
        Mono {
            visible: line.compact && !!line.holder.context
            text: "·"
            color: line.dimColor
        }
        Mono {
            visible: !!line.holder.context
            text: (line.compact ? "" : "· ") + line.holder.context
        }
    }

    Mono {
        id: bytes
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        visible: !!line.holder.bytes
        text: "· " + line.holder.bytes
    }
}
