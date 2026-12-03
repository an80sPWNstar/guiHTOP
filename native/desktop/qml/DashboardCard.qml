import QtQuick
import QtQuick.Layouts

Rectangle {
    id: card
    default property alias content: body.data
    property alias contentSpacing: body.spacing
    property bool alignContentTop: false
    implicitHeight: body.implicitHeight + 26
    implicitWidth: 120
    radius: 10
    border.color: "#1affffff"
    gradient: Gradient {
        GradientStop { position: 0; color: "#0bffffff" }
        GradientStop { position: 1; color: "#05ffffff" }
    }
    ColumnLayout {
        id: body
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: 15
        anchors.rightMargin: 15
        anchors.topMargin: 13
        height: card.alignContentTop ? implicitHeight : parent.height - 26
        spacing: 8
    }
}
